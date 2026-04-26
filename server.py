"""
server.py
FastAPI backend that serves the admin web UI and exposes API endpoints
for PDF upload, topic extraction, and flashcard generation.
"""

import os
import json
import uuid
from pathlib import Path

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

# Ensure .tmp directory exists
TMP_DIR = Path(".tmp")
TMP_DIR.mkdir(exist_ok=True)

app = FastAPI(title="Sabak PDF Agent")

# Supabase client
supabase: Client = create_client(
    os.getenv("SUPABASE_URL", ""),
    os.getenv("SUPABASE_KEY", ""),
)

# Serve static files (the web UI)
app.mount("/static", StaticFiles(directory="static"), name="static")

# In-memory store for session data (PDF text, topics, etc.)
sessions: dict = {}


@app.get("/")
async def serve_ui():
    """Serve the admin web UI."""
    return FileResponse("static/index.html")


@app.post("/api/upload")
async def upload_pdf(file: UploadFile = File(...)):
    """
    Upload a PDF file, save it to .tmp/, extract text using parse_pdf tool.
    Returns a session_id and the extracted text stats.
    """
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are accepted.")

    session_id = str(uuid.uuid4())
    file_path = TMP_DIR / f"{session_id}.pdf"

    # Save the uploaded file
    content = await file.read()
    with open(file_path, "wb") as f:
        f.write(content)

    # Extract text using the parse_pdf tool
    try:
        from tools.parse_pdf import parse_pdf
        text = parse_pdf(str(file_path))
    except Exception as e:
        # Clean up the file on failure
        file_path.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=str(e))

    # Store session data
    sessions[session_id] = {
        "file_path": str(file_path),
        "file_name": file.filename,
        "text": text,
        "text_length": len(text),
    }

    return {
        "session_id": session_id,
        "file_name": file.filename,
        "text_length": len(text),
        "page_count": text.count("--- Page "),
    }


@app.post("/api/extract-topics")
async def extract_topics_endpoint(
    session_id: str = Form(...),
    topics_to_ignore: str = Form(""),
    system_prompt: str = Form(""),
):
    """
    Run Gemini topic extraction on the uploaded PDF text.
    Returns a list of topics with estimated card counts.
    """
    if session_id not in sessions:
        raise HTTPException(status_code=404, detail="Session not found. Please upload a PDF first.")

    session = sessions[session_id]
    chapter_text = session["text"]

    try:
        from tools.extract_topics import extract_topics
        topics = extract_topics(chapter_text, topics_to_ignore, system_prompt)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Topic extraction failed: {str(e)}")

    # Store topics in session
    session["topics"] = topics
    session["topics_to_ignore"] = topics_to_ignore

    return {"topics": topics}


@app.post("/api/generate-cards")
async def generate_cards_endpoint(
    session_id: str = Form(...),
    topics: str = Form(...),
    level: str = Form(...),
    subject: str = Form(...),
    chapter: str = Form(...),
    system_prompt: str = Form(""),
):
    """
    Generate flashcards using Gemini with the approved topics.
    Returns the full flashcard JSON array.
    """
    if session_id not in sessions:
        raise HTTPException(status_code=404, detail="Session not found. Please upload a PDF first.")

    session = sessions[session_id]
    chapter_text = session["text"]

    try:
        approved_topics = json.loads(topics)
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid topics JSON.")

    # Filter out topics with 0 cards
    approved_topics = [t for t in approved_topics if t.get("estimated_cards", 0) > 0]

    if not approved_topics:
        raise HTTPException(status_code=400, detail="No topics with cards to generate.")

    try:
        from tools.generate_flashcards import generate_flashcards
        flashcards = generate_flashcards(
            chapter_text=chapter_text,
            topics=approved_topics,
            level=level,
            subject=subject,
            chapter=chapter,
            system_prompt=system_prompt,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Card generation failed: {str(e)}")

    # Save the output to .tmp/ for download
    output_filename = f"{session_id}_flashcards.json"
    output_path = TMP_DIR / output_filename
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(flashcards, f, indent=2, ensure_ascii=False)

    session["output_file"] = str(output_path)
    session["flashcards"] = flashcards

    return {"flashcards": flashcards, "download_file": output_filename}


@app.get("/api/download/{filename}")
async def download_file(filename: str):
    """Download a generated JSON file."""
    file_path = TMP_DIR / filename
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="File not found.")
    return FileResponse(
        str(file_path),
        media_type="application/json",
        filename=filename,
    )


# ── Flashcard Chapters CRUD (Supabase) ──

class ChapterPayload(BaseModel):
    chapter_name: str
    level: str = ""
    subject: str = ""
    flashcards_json: list


class ChapterUpdate(BaseModel):
    chapter_name: str | None = None
    level: str | None = None
    subject: str | None = None
    flashcards_json: list | None = None


@app.get("/api/chapters")
async def list_chapters():
    """List all saved chapters (metadata only, without full flashcard JSON)."""
    try:
        result = (
            supabase.table("flashcard_chapters")
            .select("id, chapter_name, level, subject, flashcards_json, created_at, updated_at")
            .order("updated_at", desc=True)
            .execute()
        )
        # Add card count without sending full JSON
        chapters = []
        for row in result.data:
            total_cards = sum(
                len(t.get("flashcards", [])) for t in (row.get("flashcards_json") or [])
            )
            chapters.append({
                "id": row["id"],
                "chapter_name": row["chapter_name"],
                "level": row.get("level", ""),
                "subject": row.get("subject", ""),
                "card_count": total_cards,
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
            })
        return {"chapters": chapters}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to list chapters: {str(e)}")


@app.get("/api/chapters/{chapter_id}")
async def get_chapter(chapter_id: str):
    """Get full flashcard data for a saved chapter."""
    try:
        result = (
            supabase.table("flashcard_chapters")
            .select("*")
            .eq("id", chapter_id)
            .single()
            .execute()
        )
        return result.data
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Chapter not found: {str(e)}")


@app.post("/api/chapters")
async def save_chapter(payload: ChapterPayload):
    """Save a new chapter with its flashcards."""
    try:
        result = (
            supabase.table("flashcard_chapters")
            .insert({
                "chapter_name": payload.chapter_name,
                "level": payload.level,
                "subject": payload.subject,
                "flashcards_json": payload.flashcards_json,
            })
            .execute()
        )
        return result.data[0]
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save chapter: {str(e)}")


@app.put("/api/chapters/{chapter_id}")
async def update_chapter(chapter_id: str, payload: ChapterUpdate):
    """Update flashcards (or metadata) for an existing chapter."""
    update_data = {k: v for k, v in payload.model_dump().items() if v is not None}
    if not update_data:
        raise HTTPException(status_code=400, detail="No fields to update.")
    try:
        result = (
            supabase.table("flashcard_chapters")
            .update(update_data)
            .eq("id", chapter_id)
            .execute()
        )
        if not result.data:
            raise HTTPException(status_code=404, detail="Chapter not found.")
        return result.data[0]
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to update chapter: {str(e)}")


@app.delete("/api/chapters/{chapter_id}")
async def delete_chapter(chapter_id: str):
    """Delete a saved chapter."""
    try:
        result = (
            supabase.table("flashcard_chapters")
            .delete()
            .eq("id", chapter_id)
            .execute()
        )
        if not result.data:
            raise HTTPException(status_code=404, detail="Chapter not found.")
        return {"deleted": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete chapter: {str(e)}")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)

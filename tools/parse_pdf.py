"""
tools/parse_pdf.py
Extracts text from a PDF file using Gemini Vision OCR.
Uploads the PDF directly to Gemini for text extraction — works with
both native-text and scanned/image-based PDFs.
"""

import os
from google import genai
from dotenv import load_dotenv

load_dotenv()

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))


def parse_pdf(file_path: str) -> str:
    """
    Extract all text from a PDF file using Gemini Vision.

    Args:
        file_path: Path to the PDF file.

    Returns:
        The full extracted text as a single string.

    Raises:
        FileNotFoundError: If the PDF file does not exist.
        Exception: If text extraction fails.
    """
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    # Upload PDF to Gemini and extract text via vision
    uploaded_file = client.files.upload(file=file_path)

    response = client.models.generate_content(
        model="gemini-2.0-flash",
        contents=[
            uploaded_file,
            """Extract ALL the text from this PDF document.
Return ONLY the raw text content, organized by page.
Format each page as:
--- Page X ---
[text content of that page]

Rules:
- Extract every word, heading, paragraph, and caption
- Preserve the original structure and order of the content
- Do NOT add any commentary, summaries, or annotations
- Do NOT skip any content — include everything on every page
- If a page has diagrams or figures, describe them briefly in brackets like [Diagram: description]"""
        ],
    )

    result = response.text.strip()

    if not result or len(result) < 50:
        raise Exception(
            "Could not extract text from the PDF. "
            "The file may be corrupted, empty, or password-protected."
        )

    return result


if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        print("Usage: python parse_pdf.py <path_to_pdf>")
        sys.exit(1)

    text = parse_pdf(sys.argv[1])
    print(f"Extracted {len(text)} characters from PDF.")
    print(text[:500])

"""
tools/generate_flashcards.py
Uses Gemini API (google.genai SDK) to generate flashcards in the predefined
JSON format from chapter text and admin-approved topics.
Includes retry logic with exponential backoff for rate limit handling.
Uses Gemini structured output to enforce valid JSON responses.
"""

import json
import os
import re
import time
from google import genai
from google.api_core import exceptions as google_exceptions
from pydantic import BaseModel, Field, TypeAdapter
from typing import List
from dotenv import load_dotenv

load_dotenv()

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

MODEL_NAME = "gemini-2.0-flash"
MAX_RETRIES = 3


# ── Pydantic schemas for structured output ──

class Flashcard(BaseModel):
    term: str = Field(description="The term or concept name")
    definition: str = Field(description="A simple, easy-to-understand explanation")


class TopicGroup(BaseModel):
    level: str = Field(description="Academic level, e.g. 'A Levels'")
    subject: str = Field(description="Subject name, e.g. 'AP Biology'")
    chapter: str = Field(description="Chapter name")
    topic: str = Field(description="Topic name from the chapter")
    flashcards: List[Flashcard] = Field(description="List of flashcards for this topic")


def _call_gemini_with_retry(prompt: str, response_schema=None) -> str:
    """Call Gemini API with automatic retry on rate limit errors."""
    config = {}
    if response_schema is not None:
        config["response_mime_type"] = "application/json"
        config["response_json_schema"] = response_schema

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            response = client.models.generate_content(
                model=MODEL_NAME,
                contents=prompt,
                config=config if config else None,
            )
            return response.text.strip()
        except google_exceptions.ResourceExhausted as e:
            error_msg = str(e)
            wait_time = _extract_retry_delay(error_msg, default=15 * attempt)
            if attempt == MAX_RETRIES:
                raise Exception(
                    f"Rate limit exceeded after {MAX_RETRIES} retries. "
                    f"Please wait a minute and try again."
                ) from e
            print(f"[Retry {attempt}/{MAX_RETRIES}] Rate limited. Waiting {wait_time}s...")
            time.sleep(wait_time)
        except Exception as e:
            raise Exception(f"Gemini API error: {str(e)}") from e

    raise Exception("Unexpected error in retry loop.")


def _extract_retry_delay(error_msg: str, default: int = 15) -> int:
    """Extract the retry delay from a Gemini rate limit error message."""
    match = re.search(r"retry_delay\s*\{\s*seconds:\s*(\d+)", error_msg)
    if match:
        return int(match.group(1))
    return default


def _parse_json_response(response_text: str) -> list:
    """Parse JSON from Gemini structured output response."""
    text = response_text.strip()
    # With structured output, markdown fences shouldn't appear,
    # but strip them as a safety net just in case.
    if text.startswith("```"):
        lines = text.split("\n")
        text = "\n".join(lines[1:-1])
    return json.loads(text)


def generate_flashcards(
    chapter_text: str,
    topics: list[dict],
    level: str,
    subject: str,
    chapter: str,
    system_prompt: str = "",
) -> list[dict]:
    """
    Generate flashcards from chapter text using approved topics.

    Args:
        chapter_text: The full extracted text from the chapter PDF.
        topics: Admin-approved list of topics with card counts.
                [{ "topic": "...", "estimated_cards": N }, ...]
        level: Academic level (e.g., "A Levels")
        subject: Subject name (e.g., "AP Biology")
        chapter: Chapter name (e.g., "Acellular Life")
        system_prompt: Optional custom instructions from the admin.

    Returns:
        A list of dicts in the predefined flashcard JSON format.
    """
    topics_instruction = "\n".join(
        f'  - Topic: "{t["topic"]}" → Generate exactly {t["estimated_cards"]} flashcards'
        for t in topics
        if t.get("estimated_cards", 0) > 0
    )

    prompt = f"""You are a flashcard generation assistant. Generate flashcards from the chapter text below following the system prompt instructions.

CURRENT PHASE: Phase 2 — Flashcard Generation
Follow the Phase 2 instructions from the system prompt below. Also follow any global principles.

SYSTEM PROMPT:
{system_prompt.strip() if system_prompt.strip() else "Generate clear, concise flashcards from the chapter text."}

TOPICS AND CARD COUNTS (generate exactly this many cards per topic):
{topics_instruction}

METADATA:
- Level: {level}
- Subject: {subject}
- Chapter: {chapter}

OUTPUT FORMAT:
Return ONLY a valid JSON array with this exact structure. No markdown, no code blocks, just raw JSON:
[
  {{
    "level": "{level}",
    "subject": "{subject}",
    "chapter": "{chapter}",
    "topic": "Topic Name",
    "flashcards": [
      {{
        "term": "Term Name",
        "definition": "A simple, easy-to-understand explanation."
      }}
    ]
  }}
]

Each object in the array represents one topic. Each topic contains its flashcards array.

CHAPTER TEXT:
{chapter_text}
"""

    response_text = _call_gemini_with_retry(
        prompt,
        response_schema=TypeAdapter(list[TopicGroup]).json_schema(),
    )
    flashcards = _parse_json_response(response_text)
    return flashcards


if __name__ == "__main__":
    sample_topics = [{"topic": "Cell Structure", "estimated_cards": 3}]
    sample_text = "Cells are the basic unit of life. They contain a nucleus, mitochondria, and cell membrane."
    result = generate_flashcards(sample_text, sample_topics, "O Levels", "Biology", "The Cell")
    print(json.dumps(result, indent=2))

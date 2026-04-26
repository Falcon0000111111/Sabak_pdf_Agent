"""
tools/extract_topics.py
Uses Gemini API (google.genai SDK) to analyze chapter text and extract topics
with estimated flashcard counts.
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


# ── Pydantic schema for structured output ──

class Topic(BaseModel):
    topic: str = Field(description="The topic name — use exact headings/subheadings from the text")
    estimated_cards: int = Field(description="Number of flashcards that can be created for this topic")
    card_type: str = Field(description="Either 'STANDALONE' or 'AGGREGATE'")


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


def extract_topics(
    chapter_text: str,
    topics_to_ignore: str = "",
    system_prompt: str = "",
) -> list[dict]:
    """
    Analyze chapter text and extract topics with estimated flashcard counts.

    Args:
        chapter_text: The full extracted text from the chapter PDF.
        topics_to_ignore: Optional admin instructions on topics to skip.
        system_prompt: Optional custom instructions from the admin.

    Returns:
        A list of dicts: [{ "topic": "...", "estimated_cards": N, "card_type": "STANDALONE|AGGREGATE" }, ...]
    """
    ignore_instruction = ""
    if topics_to_ignore.strip():
        ignore_instruction = f"""
TOPICS TO IGNORE:
The admin has specified the following topics or content to SKIP entirely.
Do NOT include these in your output:
{topics_to_ignore}
"""

    prompt = f"""You are a topic extraction assistant. Analyze the chapter text below and extract all distinct topics that can be turned into flashcards, following the system prompt instructions.

CURRENT PHASE: Phase 1 — Analysis & Topic Extraction
Follow the Phase 1 instructions from the system prompt below. Also follow any global principles.

SYSTEM PROMPT:
{system_prompt.strip() if system_prompt.strip() else "Extract all major topics from the chapter text. Use exact headings from the text as topic names. Estimate flashcard counts conservatively."}

{ignore_instruction}

OUTPUT FORMAT (return ONLY valid JSON, no markdown, no code blocks):
[
  {{ "topic": "Exact Heading From Text", "estimated_cards": 8, "card_type": "STANDALONE" }},
  {{ "topic": "Another Heading", "estimated_cards": 5, "card_type": "AGGREGATE" }}
]

FIELD DEFINITIONS:
- "topic": The topic name — use exact headings/subheadings from the text
- "estimated_cards": Number of flashcards that can be created for this topic
- "card_type": Either "STANDALONE" (each card is an independent fact/definition) or "AGGREGATE" (cards build on each other to explain a process or concept)

CHAPTER TEXT:
{chapter_text}
"""

    response_text = _call_gemini_with_retry(
        prompt,
        response_schema=TypeAdapter(list[Topic]).json_schema(),
    )
    topics = _parse_json_response(response_text)
    return topics


if __name__ == "__main__":
    sample_text = "This is a test chapter about cells. Cells have membranes, organelles, and nuclei."
    result = extract_topics(sample_text)
    print(json.dumps(result, indent=2))

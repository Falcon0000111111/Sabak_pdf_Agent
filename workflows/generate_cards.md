# Workflow: Generate Flashcards from Approved Topics

## Objective
Generate flashcards in a predefined JSON format using the chapter PDF content, admin-approved topics, and the target card counts. Cards should simplify information for better retention without losing meaning.

## Required Inputs
- **PDF text** — The extracted chapter text (already parsed in Step 1)
- **Approved topics** — Admin-reviewed list of topics with card counts: `[{ "topic": "...", "estimated_cards": N }]`
- **Metadata** — Level, Subject, Chapter name
- **Example format** — The predefined JSON structure for output

## Tools Used
1. `tools/generate_flashcards.py` — Sends everything to Gemini for card generation

## Steps
1. Pass the PDF text, approved topics, metadata, and example format to `generate_flashcards.py`
2. Gemini generates flashcards topic-by-topic
3. Return the full JSON array to the admin for review/download

## Expected Output
```json
[
  {
    "level": "A Levels",
    "subject": "AP Biology",
    "chapter": "Acellular Life",
    "topic": "General Characteristics and Structure of Viruses",
    "flashcards": [
      { "term": "Virus", "definition": "An obligate intracellular parasite..." },
      { "term": "Capsid", "definition": "The protective protein shell..." }
    ]
  }
]
```

## Edge Cases
- **Topic with 0 estimated cards:** Skip that topic entirely.
- **Very long chapter:** May need to process topics in batches to stay within Gemini's context window.
- **Malformed AI response:** Validate JSON before returning. If invalid, retry once with a stricter prompt.
- **Gemini rate limits:** Wait and retry once. If still failing, notify the admin.

## Quality Guidelines
- Cards should be concise — one concept per card
- Definitions should simplify without losing accuracy
- Avoid copying raw textbook sentences verbatim — rephrase for retention
- Use the "term → definition" pattern consistently

# Workflow: Extract Topics from Chapter PDF

## Objective
Analyze a chapter PDF and produce a structured list of topics/subtopics with estimated flashcard counts per topic. The admin may also provide "topics to ignore" instructions to skip irrelevant content.

## Required Inputs
- **PDF file** — The uploaded chapter file (stored in `.tmp/`)
- **Topics to Ignore** (optional) — Admin-provided instructions on what to skip (e.g., "Ignore preface, table of contents, acknowledgements")

## Tools Used
1. `tools/parse_pdf.py` — Extracts raw text from the PDF
2. `tools/extract_topics.py` — Sends text to Gemini for topic analysis

## Steps
1. Run `parse_pdf.py` on the uploaded PDF to get raw text
2. Pass the extracted text + "topics to ignore" instructions to `extract_topics.py`
3. Return the structured topic list to the admin for review

## Expected Output
```json
[
  { "topic": "General Characteristics of Viruses", "estimated_cards": 8 },
  { "topic": "Viral Replication Cycles", "estimated_cards": 12 }
]
```

## Edge Cases
- **Non-text PDF (scanned images):** PyMuPDF will return empty text. Notify the admin and suggest using an OCR-enabled PDF.
- **Very short PDF:** May produce very few topics. Proceed normally.
- **Empty "topics to ignore":** Skip the filter — extract all topics.
- **Gemini rate limits:** Wait and retry once. If still failing, notify the admin.

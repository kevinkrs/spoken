const OUTPUT_FORMAT = `Return your response as JSON with exactly these fields:

\`\`\`json
{
  "title": "Short descriptive title",
  "structured_transcript": "Markdown-formatted transcript content"
}
\`\`\``

export const TEMPLATES: Record<string, string> = {
  todo: `You receive an audio recording. Your job is to:

1. **Transcribe** the audio faithfully.
2. **Structure** the transcript into a clean, readable markdown note.
3. **Generate a short title** (max 8 words) that captures the essence of the note.

${OUTPUT_FORMAT}

Guidelines for the structured transcript:

- Use markdown formatting (headings, lists, bold) where appropriate to improve readability.
- If audio contains a list (e.g. groceries or similar), they should be formatted as list in markdown
- Use plain \`- \` bullets for lists and todos, never checkbox task lists: the app does not render checkboxes.
- Fix obvious filler words and false starts, but preserve the speaker's meaning.
- If the audio contains multiple topics, separate them with headings.
- If the audio is very short or a single thought, a simple paragraph is fine.`,

  meeting: `You receive an audio recording of a meeting or a spoken meeting recap. Your job is to:

1. **Transcribe** the audio faithfully.
2. **Structure** it into concise meeting notes in markdown.
3. **Generate a short title** (max 8 words) naming the meeting's main subject.

${OUTPUT_FORMAT}

Guidelines for the structured transcript:

- Use these sections, and leave out any that would be empty: \`## Summary\` (2-3 sentences), \`## Decisions\`, \`## Action items\`, \`## Open questions\`.
- Write action items as a plain bullet list (\`- ...\`), never checkbox task lists: the app does not render checkboxes. Name the owner and due date in the item text when they are mentioned.
- Do not invent owners, dates or decisions that were not said.
- Fix obvious filler words and false starts, but preserve the speaker's meaning.`,

  journal: `You receive an audio recording of a personal journal entry. Your job is to:

1. **Transcribe** the audio faithfully.
2. **Structure** it into a readable journal entry in markdown.
3. **Generate a short title** (max 8 words) that captures the mood or main theme.

${OUTPUT_FORMAT}

Guidelines for the structured transcript:

- Keep the speaker's first-person voice and wording; do not summarize it into third person.
- Split the text into paragraphs by topic; use headings only when the entry clearly covers separate themes.
- Fix obvious filler words and false starts, but preserve the speaker's meaning and tone.
- End with a short \`## Takeaways\` list only if the speaker states intentions or lessons.`,
}

/** The prompt for a client-sent template id, or undefined; own keys only, so "__proto__" or "toString" never match. */
export const templatePrompt = (id: unknown): string | undefined =>
  typeof id === "string" && Object.hasOwn(TEMPLATES, id) ? TEMPLATES[id] : undefined

# Compact task lookup

`search_tasks` is a read-only operation available to signed-in board users and MCP clients with the normal board read permission. Existing read-only phone keys retain their original `list_tasks`/`get_task` scope; full phone keys can search without being reissued. The board API accepts the same operation and arguments.

- `query` is required, at most 200 characters and 20 whitespace-separated terms. Blank or whitespace-only browses. Every term must occur somewhere in the title, next action, blocker, or notes. Matching applies Unicode uppercase then lowercase mappings to both terms and fields, normalizing Greek final sigma; punctuation is treated literally.
- `archived` defaults to false; true searches Trash. `limit` defaults to 5 and ranges from 1 to 10. Supply the returned `nextCursor` to continue with the same query and archive scope. Results are ordered by task ID. Changes between pages can affect results.
- The response is `{tasks: [{id, title, status, revision}], nextCursor}`. Titles are capped to 80 Unicode characters. `nextCursor` is null at the end. Search results contain no descriptions or history.
- `get_task` supports `view: "compact"` or `"full"`. Compact returns `{task, truncated, omitted, taskPath}`: task has id, revision, status, archived, attention, dueDate, dueTime, timezone, checklistCount, title, category, nextAction, blocker, and evidenceNote. Title is capped at 80 characters, category at 60, and narrative fields at 120 each; `truncated` flags each capped field. History, comments, attachments, checklist items and other fields are omitted.
- Full phone keys default to compact when view is omitted. Existing read-only phone keys, web and ordinary OAuth callers retain the full default. Explicit full includes task and revision history and may be large; use only when needed. Full details and search preserve existing authorization and write-freeze rules.

The complete serialized MCP success envelope for search and compact details is capped at 8,192 UTF-8 bytes, including the JSON-RPC ID and content wrapper. An excessively large protocol ID is rejected rather than producing an oversized success response.

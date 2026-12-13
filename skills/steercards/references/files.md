# Images and card artifacts

Use inline images for Markdown screenshots and photos. Use a card HTML artifact for a demo, report or interactive review. New artifacts are private to card readers.

## Inline images

Describe `create_image_upload` and prepare metadata from **local bytes**: file name, supported MIME, size, base64 SHA-256 and stable `clientRequestId`. PUT those bytes to the returned URL with exactly the returned headers, then `complete_image_upload`. Preparation URLs expire after ten minutes. MCP does not accept local file paths or base64 binary payloads in place of this transfer.

Use the returned stable Markdown/URL when updating a freshly read card description. Completion does not edit a card. `get_image` supplies metadata and a short-lived download URL; do not save that temporary URL in a permanent document. Client vision support is separate from metadata access.

On uncertainty call `get_image_upload`. A ready image is reusable; completion is idempotent. Completed images cannot be cancelled. A different file under the same request ID conflicts. Source-workspace deletion or eventual reference cleanup can invalidate public images.

## Card HTML artifacts

Describe each tool first. Include `projectId`, `boardId`, `cardId` and the acting profile or claim fence when applicable. Readers inherit card access. Creating, replacing, sharing and deleting require card edit access.

### Save a complete bundle

Use `write_artifact` for UTF-8 text. A new bundle is private. Omit `id` and pass `expectedRevision: null`. Replace the sample IDs and generate a new `clientRequestId` (e.g. a UUID) for each new intent. Example arguments for `call write_artifact --stdin`:

```json
{
  "projectId": 1, "boardId": 2, "cardId": 3,
  "title": "Color picker", "clientRequestId": "example_color_picker_01",
  "expectedRevision": null,
  "files": [
    {"path": "index.html", "content": "<!doctype html><title>Color</title><link rel='stylesheet' href='style.css'><button>Blue</button><script src='app.js'></script>"},
    {"path": "style.css", "content": "button { color: blue }"},
    {"path": "app.js", "content": "document.querySelector('button').onclick = () => document.body.style.background = 'lightblue'"}
  ]
}
```

- Supply a single root HTML file or root `index.html` when multiple HTML files exist. Use relative paths with forward slashes. Include all dependencies, even unchanged ones. Supported assets include JS/MJS, CSS, SVG, PNG, JPEG, GIF and WebP. Render Markdown reports as HTML.
- Before editing, read `list_artifacts` → `entries`. Check `id`, `revision`, `paths` and `publicUrl`. Read each needed file with `get_artifact` using `id`, `revision` and `path`. Decode binary content according to `encoding`.
- Replace with the same `id`, current bundle revision as `expectedRevision`, title and **all files**. Omitted files disappear. Earlier HTML is unavailable. On conflict, re-read, reconcile edits and submit a new request. Never blindly advance the revision. To copy, create a new private bundle on the destination card.
- For a lost save response, inspect `get_artifact_request` with the original `clientRequestId`. Reuse the same ID and payload only for exact retries. To delete the whole bundle and revoke its link use `delete_artifact` with `id` and `expectedRevision`.

### Share deliberately

Return the internal `url` resolved against the app origin by default. `get_artifact_url` with `id` reads the links without changing access. Only on explicit request, use `set_artifact_public` with `id` and `enabled: true` to issue a `publicUrl`. Anyone with it can read **all files including unreferenced assets**, and every later save immediately updates that same public link. Review the entire bundle before sharing or replacing a public artifact. To revoke permanently pass `enabled: false`. Sharing again issues a new URL.

### Binary assets or larger requests

1. Use `create_artifact_upload` with the same bundle metadata and replace each file object with `path`, `contentType`, byte `size` and `checksumSha256` (base64 SHA-256). Use `text/javascript` for JS/MJS. Text and SVG allow 1 MiB per file, raster images 10 MiB. Card limits are 100 MiB and 200 files. Count folders toward the 200-entry bundle limit. JSON requests have a separate 7 MiB limit.
2. PUT each original file to its signed URL with exactly the supplied headers. Never send the Agent Key or cookies to storage. Keep signed URLs out of logs.
3. Call `complete_artifact_upload` with `uploadId` and check for `ready` and `bundle`. On uncertainty inspect `get_artifact_upload`. Resume pending transfers, wait for verification or reuse a ready result. Cancel unfinished transfers with `cancel_artifact_upload`. For rejected, cancelled or expired uploads start a corrected request against current state.

### Collect choices in the internal viewer

The sandbox runs scripts without same-origin access. Use trusted HTTPS scripts, CSS and images only. External scripts can read the page. Fetch and XHR are blocked. Verify in the authorized viewer without making the artifact public.

Send selected labels on change and request a comment draft only on a user action. Implement `applySelections` in the page. The viewer restores unsubmitted choices for the same browser, account and revision.

```js
window.addEventListener('steercards:restore', event => applySelections(event.detail))
function selectionChanged(items) {
  parent.postMessage({ type: 'steercards:selection', items }, '*')
}
function addToDraft(items) {
  parent.postMessage({ type: 'steercards:draft', items }, '*')
}
```

Use up to 100 nonempty strings of at most 500 characters each, 8,000 characters total including newlines. Steercards attaches the revision. The user reviews and posts the comment. Public pages have no card comment integration.

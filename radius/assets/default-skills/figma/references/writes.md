# Writes — mutations against the user's real account

Everything here changes the user's actual Figma. **Confirm before every write:** state exactly what
you'll create/post and on which file, and get an explicit go-ahead. Never write speculatively.

Editing the *design itself* (creating/modifying nodes, variables, components) is **not possible**
over the cookie/Dev-Mode browser surface — it would need Figma's Plugin API running inside the
editor, which this skill does not use. This file covers only the cookie-reachable writes (comments).

## CSRF — capture, don't guess

Figma uses session + AWS-WAF auth; there is **no plain `figma-csrf`/`csrftoken` cookie** to read
(verified — the readable cookies don't include one), and the `browser_run` body can't read
`document.cookie` anyway. So `figmaApi.post()` does **not** auto-attach a CSRF header. Before any
write, capture how the real app authorizes the same POST and replay it:

1. Arm the network facade (`tab.network`) — or watch the app's request — for the relevant action.
2. Perform the action once in the app (or observe it happen).
3. Read the exact request: method, path, **every** auth/CSRF header (name + value), and the JSON body.
4. Replay it. If `figmaApi.post(path, body)` 403s, add the captured header(s):

```js
// after capturing { path, body, headers } from a real request:
const r = await fetch('https://www.figma.com' + path, {
  method: 'POST', credentials: 'include',
  headers: { accept: 'application/json', 'content-type': 'application/json', ...capturedHeaders },
  body: JSON.stringify(body),
});
return { status: r.status, body: await r.text() };
```

Don't brute-force write shapes blind — capture, then replay.

## Post a comment (confirmed reachable)

`POST /api/file/{key}/comments` (singular **file**, the file key). Body shape is best captured from a
real request, but is typically `{ message, client_meta }` (where `client_meta` positions the pin).
For a file-level (unpinned) comment, a minimal message is usually enough.

```js
// CONFIRM with the user first: "Post comment '<text>' on <file name>?"
const { key } = globalThis.figmaApi.parseUrl('PASTE_FILE_URL');
return await globalThis.figmaApi.post('/api/file/' + key + '/comments', { message: 'THE COMMENT TEXT' });
```

If it 4xxs, capture a real comment POST (above) to learn the exact body (`client_meta`, reply
threading via `parent_id`, etc.) and adjust.

## Create a new file

A file-creation POST exists but its shape isn't captured here (creating files has side effects, so it
wasn't probed). If the user explicitly wants a new file: capture the real `create` request from the
app's "New file" action (network panel), then replay it with `figmaApi.post()`. Confirm first.

## Rule of thumb

- Reads: just do them.
- Writes: name the exact effect, get a yes, then do the smallest possible write and report back what
  changed (e.g. the new comment id / URL).

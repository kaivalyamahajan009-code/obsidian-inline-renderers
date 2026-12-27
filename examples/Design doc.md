# Link shortener

## Request path

```dot
digraph {
  rankdir=LR
  node [shape=box, style=rounded, fontname="Helvetica"]
  edge [fontname="Helvetica", fontsize=11]
  Browser -> API [label="GET /x7Qp"]
  API -> Cache [label="look up"]
  Cache -> Database [label="miss", style=dashed]
  API -> Browser [label="302 redirect"]
}
```

## API response

Click a row to open nested values.

```json
{
  "code": "x7Qp",
  "target": "https://example.com/a/long/path",
  "clicks": 128,
  "owner": {"id": 42, "plan": "free"},
  "tags": ["docs", "launch"]
}
```

## Try the form

A working prototype. Press play, then type in the box.

```tsx
import React, { useState } from "react";

export default function App() {
  const [url, setUrl] = useState("https://example.com/pricing");
  const valid = /^https?:\/\/[^\s.]+\.\S+$/.test(url);
  return (
    <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
      <label htmlFor="url">Paste a long link</label>
      <input id="url" value={url} onChange={e => setUrl(e.target.value)}
        style={{ padding: 8, borderRadius: 6, border: "1px solid #aab" }} />
      <button disabled={!valid} style={{ padding: 8, borderRadius: 6 }}>
        {valid ? "Shorten link" : "Enter a full URL"}
      </button>
    </div>
  );
}
```

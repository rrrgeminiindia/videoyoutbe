"""Verify fixed max_comments format works."""
from yt_dlp import YoutubeDL

url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

# Fixed format: max-comments, max-parents, max-replies, max-replies-per-thread
# Old broken: ["200", "0", "0", "0"]  -- max-parents=0 meant NO parent comments!
# Fixed:      ["200", "200", "0", "0"] -- get 200 parent comments, skip replies
options = {
    "getcomments": True,
    "skip_download": True,
    "quiet": False,
    "no_warnings": False,
    "js_runtimes": {"deno": {}, "node": {}},
    "remote_components": {"ejs:github"},
    "extractor_args": {"youtube": {"max_comments": ["200", "200", "0", "0"]}},
}

print(f"Fetching comments from: {url}")
with YoutubeDL(options) as ydl:
    info = ydl.extract_info(url, download=False)

comments = info.get("comments") or []
print(f"\nTotal comments fetched: {len(comments)}")

if comments:
    for c in comments[:5]:
        text = c.get("text", "")[:120]
        author = c.get("author", "?")
        likes = c.get("like_count", 0)
        print(f"  [{author}] (likes={likes}): {text}")
    
    # Check how many have timestamps
    import re
    ts_re = re.compile(r'(?:\d{1,2}:\d{2}:\d{2}|\d{1,3}:\d{2})')
    with_ts = [c for c in comments if ts_re.search(c.get("text", ""))]
    print(f"\nComments with timestamps: {with_ts.__len__()}")
    for c in with_ts[:5]:
        print(f"  [{c.get('author')}]: {c.get('text', '')[:100]}")
else:
    print("NO COMMENTS RETURNED!")

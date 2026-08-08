from __future__ import annotations

import re
from dataclasses import dataclass, field

from yt_dlp import YoutubeDL


@dataclass
class TimestampComment:
    seconds: float
    timestamp_text: str
    comment_text: str
    author: str
    likes: int = 0


TIMESTAMP_RE = re.compile(
    r"""
    (?:^|(?<=\s)|(?<=\())        # start of string, after whitespace, or after (
    (?:
        (\d{1,2}):(\d{2}):(\d{2})  # H:MM:SS
        |
        (\d{1,3}):(\d{2})           # M:SS  or MM:SS
    )
    (?=$|\s|[),.\-!?])            # end, whitespace, or punctuation
    """,
    re.VERBOSE,
)


def _parse_timestamps(text: str) -> list[float]:
    """Extract all timestamps from a string and return them as seconds."""
    results: list[float] = []
    for match in TIMESTAMP_RE.finditer(text):
        if match.group(1) is not None:
            # H:MM:SS
            seconds = int(match.group(1)) * 3600 + int(match.group(2)) * 60 + int(match.group(3))
        else:
            # M:SS
            seconds = int(match.group(4)) * 60 + int(match.group(5))
        if seconds > 0:  # skip 0:00
            results.append(float(seconds))
    return results


def _deduplicate_timestamps(
    items: list[TimestampComment], threshold: float = 10.0
) -> list[TimestampComment]:
    """Keep only one entry per cluster of timestamps within *threshold* seconds.
    Prefers the entry with the most likes."""
    items_sorted = sorted(items, key=lambda x: x.seconds)
    kept: list[TimestampComment] = []
    for item in items_sorted:
        if kept and abs(item.seconds - kept[-1].seconds) < threshold:
            # Keep the one with more likes
            if item.likes > kept[-1].likes:
                kept[-1] = item
            continue
        kept.append(item)
    return kept


def fetch_comment_timestamps(
    url: str,
    max_comments: int = 200,
    dedup_threshold: float = 10.0,
) -> list[TimestampComment]:
    """Fetch YouTube comments and return timestamps mentioned in them.

    Returns a deduplicated, sorted list of TimestampComment objects.
    """
    options = {
        "getcomments": True,
        "skip_download": True,
        "quiet": False,
        "no_warnings": False,
        # max_comments format: [max-comments, max-parents, max-replies, max-replies-per-thread]
        # We want N parent comments, no replies (replies rarely contain timestamps)
        "extractor_args": {"youtube": {"max_comments": [str(max_comments), str(max_comments), "0", "0"]}},
        "js_runtimes": {"deno": {}, "node": {}},
        "remote_components": {"ejs:github"},
    }

    import logging
    logger = logging.getLogger(__name__)

    with YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=False)

    comments = info.get("comments") or []
    logger.warning(f"[comments] yt-dlp returned {len(comments)} raw comments for {url}")
    results: list[TimestampComment] = []

    for comment in comments:
        text = comment.get("text", "")
        author = comment.get("author", "Unknown")
        likes = comment.get("like_count", 0) or 0
        timestamps = _parse_timestamps(text)

        for ts in timestamps:
            results.append(
                TimestampComment(
                    seconds=ts,
                    timestamp_text=_seconds_to_display(ts),
                    comment_text=text,
                    author=author,
                    likes=likes,
                )
            )

    deduped = _deduplicate_timestamps(results, threshold=dedup_threshold)
    return deduped


def _seconds_to_display(seconds: float) -> str:
    """Convert seconds back to a human-readable timestamp string."""
    s = int(seconds)
    if s >= 3600:
        return f"{s // 3600}:{(s % 3600) // 60:02d}:{s % 60:02d}"
    return f"{s // 60}:{s % 60:02d}"

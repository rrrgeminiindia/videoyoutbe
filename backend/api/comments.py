from __future__ import annotations

import subprocess
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend.models.project import Clip
from backend.services.comments import fetch_comment_timestamps
from backend.services.storage import (
    load_clips,
    load_project,
    project_dir,
    save_clips,
)

router = APIRouter()

CLIP_DURATION = 50  # seconds per comment clip


class CommentClipRequest(BaseModel):
    timestamps: list[float]  # seconds to clip around


class CommentFetchRequest(BaseModel):
    url: str
    max_comments: int = 200


@router.post("/comment-timestamps")
def get_comment_timestamps_by_url(request: CommentFetchRequest):
    """Fetch YouTube comments containing timestamps from a raw URL (no project needed)."""
    try:
        results = fetch_comment_timestamps(request.url, max_comments=request.max_comments)
        return [
            {
                "seconds": r.seconds,
                "timestamp_text": r.timestamp_text,
                "comment_text": r.comment_text,
                "author": r.author,
                "likes": r.likes,
            }
            for r in results
        ]
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to fetch comments: {exc}")


@router.get("/projects/{project_id}/comment-timestamps")
def get_comment_timestamps(project_id: str, max_comments: int = 200):
    """Fetch YouTube comments containing timestamps for a given project."""
    try:
        project = load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Project not found")

    try:
        results = fetch_comment_timestamps(
            project.source_url, max_comments=max_comments
        )
        return [
            {
                "seconds": r.seconds,
                "timestamp_text": r.timestamp_text,
                "comment_text": r.comment_text,
                "author": r.author,
                "likes": r.likes,
            }
            for r in results
        ]
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to fetch comments: {exc}")


@router.post("/projects/{project_id}/comment-clips")
def create_comment_clips(project_id: str, request: CommentClipRequest):
    """Create 50-second raw clips from the source video at the given timestamps.

    Each clip is a fast, seek-based FFmpeg extraction (no re-encoding) stored in
    the project's clips/ directory. The clip entries are appended to the project's
    clip list so the frontend can display and render/export them like normal clips.
    """
    try:
        project = load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Project not found")

    pdir = project_dir(project_id)
    source_path = pdir / "source.mp4"
    if not source_path.exists():
        raise HTTPException(
            status_code=409, detail="Source video not downloaded yet"
        )

    video_duration = project.duration or 0
    existing_clips = load_clips(project_id)
    new_clips: list[Clip] = []

    for ts in request.timestamps:
        # Centre the 50-second window around the timestamp
        half = CLIP_DURATION / 2
        start = max(0, ts - half)
        end = ts + half
        if video_duration and end > video_duration:
            end = video_duration
            start = max(0, end - CLIP_DURATION)

        clip_id = uuid.uuid4().hex[:10]
        out_file = pdir / "clips" / f"comment_{clip_id}.mp4"
        out_file.parent.mkdir(parents=True, exist_ok=True)

        actual_duration = end - start

        # Output seeking (accurate, frame-precise cutting) with re-encode.
        # Input seeking (-ss before -i) with -c copy snaps to keyframes and
        # produces clips much shorter than requested.
        cmd = [
            "ffmpeg", "-y",
            "-i", str(source_path),
            "-ss", f"{start:.3f}",
            "-t", f"{actual_duration:.3f}",
            "-map", "0:v:0",
            "-map", "0:a:0?",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
            "-c:a", "aac", "-b:a", "160k",
            "-avoid_negative_ts", "make_zero",
            "-movflags", "+faststart",
            str(out_file),
        ]
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode != 0:
            raise HTTPException(
                status_code=500,
                detail=f"FFmpeg clip extraction failed: {result.stderr[-1000:]}",
            )

        clip = Clip(
            id=clip_id,
            project_id=project_id,
            start=start,
            end=end,
            title=f"Comment @ {_seconds_display(ts)}",
            transcript="",
            overall_score=0,
            reason=f"Extracted from comment timestamp {_seconds_display(ts)}",
            preview_path=str(out_file.relative_to(pdir)),
        )
        new_clips.append(clip)

    all_clips = existing_clips + new_clips
    save_clips(project_id, all_clips)
    return new_clips


def _seconds_display(seconds: float) -> str:
    s = int(seconds)
    if s >= 3600:
        return f"{s // 3600}:{(s % 3600) // 60:02d}:{s % 60:02d}"
    return f"{s // 60}:{s % 60:02d}"

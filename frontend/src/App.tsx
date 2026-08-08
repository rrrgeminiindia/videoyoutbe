import { FormEvent, useEffect, useMemo, useState } from 'react'

const API = 'http://127.0.0.1:8000'

type Project = {
  id: string
  source_url: string
  title?: string | null
  status: string
  progress: number
  message: string
  error?: string | null
}

type Clip = {
  id: string
  project_id: string
  start: number
  end: number
  title: string
  transcript: string
  overall_score: number
  reason: string
  caption_preset: string
  preview_path?: string | null
  export_path?: string | null
}

type TimestampComment = {
  seconds: number
  timestamp_text: string
  comment_text: string
  author: string
  likes: number
}

function mediaUrl(projectId: string, relativePath?: string | null) {
  if (!relativePath) return ''
  return `${API}/media/projects/${projectId}/${relativePath.replaceAll('\\', '/')}`
}

function App() {
  const [url, setUrl] = useState('')
  const [clipCount, setClipCount] = useState(3)
  const [minDuration, setMinDuration] = useState(25)
  const [maxDuration, setMaxDuration] = useState(60)
  const [captions, setCaptions] = useState(true)
  const [project, setProject] = useState<Project | null>(null)
  const [clips, setClips] = useState<Clip[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [renderingClipId, setRenderingClipId] = useState<string | null>(null)
  const [exportingClipId, setExportingClipId] = useState<string | null>(null)

  // Comment Timeframes state
  const [commentTimestamps, setCommentTimestamps] = useState<TimestampComment[]>([])
  const [selectedTimestamps, setSelectedTimestamps] = useState<Set<number>>(new Set())
  const [showComments, setShowComments] = useState(false)
  const [commentsBusy, setCommentsBusy] = useState(false)

  const isRunning = useMemo(
    () => project && !['CREATED', 'COMPLETE', 'FAILED'].includes(project.status),
    [project],
  )

  async function api(path: string, init?: RequestInit) {
    const response = await fetch(`${API}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(body.detail || `Request failed (${response.status})`)
    }
    return body
  }

  async function createAndProcess(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    setClips([])
    setCommentTimestamps([])
    setSelectedTimestamps(new Set())
    setShowComments(false)
    try {
      const created = await api('/projects', {
        method: 'POST',
        body: JSON.stringify({
          url,
          clip_count: clipCount,
          min_duration: minDuration,
          max_duration: maxDuration,
          captions,
        }),
      })
      setProject(created)
      await api(`/projects/${created.id}/process`, { method: 'POST' })
      setProject({ ...created, status: 'DOWNLOADING', progress: 1, message: 'Starting pipeline' })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!project?.id || !isRunning) return
    const timer = window.setInterval(async () => {
      try {
        const status = await api(`/projects/${project.id}/status`)
        setProject((old) => old ? { ...old, status: status.stage, progress: status.progress, message: status.message, error: status.error } : old)
        if (status.stage === 'COMPLETE') {
          const result = await api(`/projects/${project.id}/clips`)
          setClips(result)
        }
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
      }
    }, 1200)
    return () => window.clearInterval(timer)
  }, [project?.id, isRunning])

  useEffect(() => {
    if (project?.status === 'COMPLETE' && clips.length === 0) {
      api(`/projects/${project.id}/clips`).then(setClips).catch(() => undefined)
    }
  }, [project?.status])

  async function updateClip(clip: Clip, patch: Partial<Clip>) {
    setMessage('')
    try {
      const updated = await api(`/clips/${clip.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      setClips((all) => all.map((x) => x.id === clip.id ? updated : x))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function renderClip(clip: Clip) {
    setRenderingClipId(clip.id)
    setMessage(`Rendering ${clip.title}...`)
    try {
      const updated = await api(`/clips/${clip.id}/render`, { method: 'POST' })
      setClips((all) => all.map((x) => x.id === clip.id ? updated : x))
      setMessage('Preview rendered.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setRenderingClipId(null)
    }
  }

  async function exportClip(clip: Clip) {
    setExportingClipId(clip.id)
    setMessage(`Exporting ${clip.title}...`)
    try {
      const updated = await api(`/clips/${clip.id}/export`, { method: 'POST' })
      setClips((all) => all.map((x) => x.id === clip.id ? updated : x))
      setMessage('1080x1920 export complete.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setExportingClipId(null)
    }
  }

  // --- Comment Timeframes functions ---

  async function fetchCommentTimestamps() {
    if (!url.trim()) return
    setCommentsBusy(true)
    setMessage('')
    try {
      const results: TimestampComment[] = await api('/comment-timestamps', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
      })
      setCommentTimestamps(results)
      setSelectedTimestamps(new Set(results.map((r) => r.seconds)))
      setShowComments(true)
      if (results.length === 0) {
        setMessage('No timestamps found in comments.')
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setCommentsBusy(false)
    }
  }

  function toggleTimestamp(seconds: number) {
    setSelectedTimestamps((prev) => {
      const next = new Set(prev)
      if (next.has(seconds)) {
        next.delete(seconds)
      } else {
        next.add(seconds)
      }
      return next
    })
  }

  function selectAllTimestamps() {
    setSelectedTimestamps(new Set(commentTimestamps.map((r) => r.seconds)))
  }

  function selectNoneTimestamps() {
    setSelectedTimestamps(new Set())
  }

  async function createCommentClips() {
    if (!project?.id || selectedTimestamps.size === 0) return
    setCommentsBusy(true)
    setMessage('Creating clips from comment timestamps...')
    try {
      const newClips: Clip[] = await api(`/projects/${project.id}/comment-clips`, {
        method: 'POST',
        body: JSON.stringify({ timestamps: Array.from(selectedTimestamps) }),
      })
      setClips((prev) => [...prev, ...newClips])
      setMessage(`Created ${newClips.length} comment clip(s).`)
      setShowComments(false)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setCommentsBusy(false)
    }
  }

  return (
    <main className="page">
      <section className="hero">
        <div>
          <p className="eyebrow">LOCAL-FIRST</p>
          <h1>AI Reel Maker</h1>
          <p className="lede">YouTube → transcript → highlights → vertical captioned clips.</p>
        </div>
      </section>

      <section className="panel">
        <form onSubmit={createAndProcess} className="form">
          <label>
            YouTube URL
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." required />
          </label>
          <div className="row">
            <label>Clips<input type="number" min="1" max="10" value={clipCount} onChange={(e) => setClipCount(Number(e.target.value))} /></label>
            <label>Min seconds<input type="number" min="10" value={minDuration} onChange={(e) => setMinDuration(Number(e.target.value))} /></label>
            <label>Max seconds<input type="number" min="15" value={maxDuration} onChange={(e) => setMaxDuration(Number(e.target.value))} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} /> Burn captions into preview/export</label>
          <button disabled={busy || !!isRunning}>Generate Reels</button>
        </form>
      </section>

      {project && (
        <section className="panel status">
          <div className="statusTop"><strong>{project.status}</strong><span>{project.progress}%</span></div>
          <div className="bar"><div style={{ width: `${project.progress}%` }} /></div>
          <p>{project.message}</p>
          {project.error && <pre className="error">{project.error}</pre>}
        </section>
      )}

      {message && <section className="notice">{message}</section>}

      {/* Comment Timeframes — always visible */}
      <section className="panel commentSection">
        <div className="commentHeader">
          <h2 className="commentTitle">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle', marginRight: 8 }}>
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            Comment Timeframes
          </h2>
          <button
            className="commentBtn"
            disabled={commentsBusy || url.trim().length === 0}
            onClick={fetchCommentTimestamps}
          >
            {commentsBusy ? 'Loading...' : showComments ? 'Refresh Comments' : 'Load Comment Timestamps'}
          </button>
        </div>
        <p className="commentDesc">Paste a YouTube URL above, then scan its comments for timestamps. Select which ones to clip (50s each).</p>

        {showComments && commentTimestamps.length > 0 && (
          <div className="timestampList">
            <div className="timestampActions">
              <button className="small" onClick={selectAllTimestamps}>Select All</button>
              <button className="small secondary" onClick={selectNoneTimestamps}>Select None</button>
              <span className="selectedCount">{selectedTimestamps.size} of {commentTimestamps.length} selected</span>
            </div>
            <div className="timestampGrid">
              {commentTimestamps.map((ts, i) => (
                <label
                  key={i}
                  className={`timestampCard ${selectedTimestamps.has(ts.seconds) ? 'selected' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={selectedTimestamps.has(ts.seconds)}
                    onChange={() => toggleTimestamp(ts.seconds)}
                  />
                  <div className="tsInfo">
                    <span className="tsTime">{ts.timestamp_text}</span>
                    <span className="tsAuthor">@{ts.author}</span>
                    {ts.likes > 0 && <span className="tsLikes">👍 {ts.likes}</span>}
                  </div>
                  <p className="tsComment">{ts.comment_text.length > 120 ? ts.comment_text.slice(0, 120) + '…' : ts.comment_text}</p>
                </label>
              ))}
            </div>
            {project?.status === 'COMPLETE' ? (
              <button
                className="createClipsBtn"
                disabled={commentsBusy || selectedTimestamps.size === 0}
                onClick={createCommentClips}
              >
                {commentsBusy ? 'Creating Clips...' : `Create ${selectedTimestamps.size} Clip(s)`}
              </button>
            ) : (
              <p className="commentWarn">⚠️ Run "Generate Reels" first to download the video, then you can create clips from these timestamps.</p>
            )}
          </div>
        )}
      </section>

      {clips.length > 0 && (
        <section className="results">
          <h2>Suggested clips</h2>
          {clips.map((clip) => (
            <article className="clip" key={clip.id}>
              <div className="videoBox">
                {clip.preview_path ? <video key={clip.preview_path} controls src={mediaUrl(clip.project_id, clip.preview_path)} /> : <div className="videoPlaceholder">Preview invalidated — render again</div>}
              </div>
              <div className="clipBody">
                <div className="score">Score {clip.overall_score.toFixed(1)}</div>
                <input className="titleInput" value={clip.title} onChange={(e) => setClips((all) => all.map((x) => x.id === clip.id ? { ...x, title: e.target.value } : x))} onBlur={() => updateClip(clip, { title: clip.title })} />
                <p>{clip.reason}</p>
                <div className="row compact">
                  <label>Start<input type="number" step="0.1" value={clip.start} onChange={(e) => setClips((all) => all.map((x) => x.id === clip.id ? { ...x, start: Number(e.target.value) } : x))} onBlur={() => updateClip(clip, { start: clip.start })} /></label>
                  <label>End<input type="number" step="0.1" value={clip.end} onChange={(e) => setClips((all) => all.map((x) => x.id === clip.id ? { ...x, end: Number(e.target.value) } : x))} onBlur={() => updateClip(clip, { end: clip.end })} /></label>
                  <label>Caption
                    <select value={clip.caption_preset} onChange={(e) => { const value = e.target.value; setClips((all) => all.map((x) => x.id === clip.id ? { ...x, caption_preset: value } : x)); updateClip(clip, { caption_preset: value }) }}>
                      <option value="clean">Clean</option>
                      <option value="bold">Bold</option>
                      <option value="karaoke">Karaoke</option>
                    </select>
                  </label>
                </div>
                <details><summary>Transcript</summary><p className="transcript">{clip.transcript}</p></details>
                <div className="actions">
                  <button onClick={() => renderClip(clip)} disabled={renderingClipId === clip.id || exportingClipId === clip.id}>{renderingClipId === clip.id ? 'Rendering…' : 'Render Preview'}</button>
                  <button className="secondary" onClick={() => exportClip(clip)} disabled={exportingClipId === clip.id || renderingClipId === clip.id}>{exportingClipId === clip.id ? 'Exporting…' : 'Export 1080×1920'}</button>
                  {clip.export_path && <a href={mediaUrl(clip.project_id, clip.export_path)} target="_blank" rel="noreferrer">Open export</a>}
                </div>
              </div>
            </article>
          ))}
        </section>
      )}
    </main>
  )
}

export default App

import React, { useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import PageSkeleton from '../components/PageSkeleton'
import { useLocation, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import { flushSync } from 'react-dom'
import { ChevronsDown, ChevronsUp, ListChecks, Loader2, Pause, Play, Plus, Send, X } from 'lucide-react'
import { meetingsApi, integrationsApi, calendarApi, reportsApi, recordingsApi } from '../services/api'
import ActionItemsList from '../components/ActionItemsList'
import ChatChannelSelector from '../components/ChatChannelSelector'
import { useToast } from '../components/vc/ToastProvider'
import EcosystemSyncStatus from '../components/EcosystemSyncStatus'
import MeetingNotesPanel from '../components/meetings/MeetingNotesPanel'
import TranscriptPanel from '../components/meetings/TranscriptPanel'
import { TranscriptRepair } from '../components/meetings/TranscriptRepair'
import { RecapReview } from '../components/meetings/RecapReview'
import { MeetingNavigation, WORKSPACE } from '../components/meetings/MeetingNavigation'
import { subscribeTrail, trailFor, trailVersion } from '../services/navTrail'
import TalkTime from '../components/meetings/TalkTime'
import ShareLink from '../components/meetings/ShareLink'
import TimecodeButton from '../components/meetings/TimecodeButton'
import CarryForward from '../components/meetings/CarryForward'
import RecordingStatus from '../components/meetings/RecordingStatus'
import RecordingPlayer from '../components/meetings/RecordingPlayer'
import { DebriefLoader } from '../components/bot/DebriefLoader'
import { LiveMeetingInsights } from '../components/meetings/LiveMeetingInsights'
import CrmSendDrawer from '../components/meetings/CrmSendDrawer'
import AudioFileDrawer from '../components/meetings/AudioFileDrawer'
import { useFollowUp, FollowUpLetter, FollowUpContext, FollowUpSending, FollowUpOptions } from '../components/meetings/FollowUpPanel'
import { isCorrection, sendBlocker, sendingView } from '../services/followUpView'
import { audioDownloadState, canPlay, isRebuildingTranscript, rebuildRecordingTranscript, toRecordingJob, toWaveformPeaks } from '../services/meetingRecorderService'
import { totalMissedMs } from '../services/micAwayWatch'
import { recordingRebuildSource } from '../services/recordingProgress'
import cache from '../services/apiCache'
import { plainTextPassage, readPassageAnchor } from '../services/meetingSourceLink'
import { clipToNotes } from '../services/searchNotesService'
import { formatClock, toSegments, toSummaryMoments } from '../services/meetingTranscriptService'
import MeetingIntelligencePanel from '../components/intelligence/MeetingIntelligencePanel'
import { BotDebrief, BotMeetingPending } from '../components/bot/BotDebrief'
import {
  TitleRule, Breadcrumbs, Section, Key, Signal, Display, Tape, Grid, Cell, Tabs, TabPanel, Drawer,
  TextInput, TextArea, Menu, ProgressLabel, useMediaQuery, PHONE_QUERY,
} from '../components/bench'
import { prefersReducedMotion, smoothScrollBehavior } from '../components/bench/motion'
import { asList, meetingDate, meetingLengthMs, formatLength } from '../services/meetingView'

const TABS_ID = 'meeting'

const COMPACT_HEAD_KEY = 'entomate-meeting-head-compact'

/**
 * Collapse or expand the meeting header. With the View Transitions API the title, keys and
 * playback morph between the two layouts while the content below slides up or down; the
 * transcript list is re-fitted inside the same update so it is measured in its new place.
 * Without the API, or with reduced motion, it switches at once.
 */
function switchHead(setCompact, next) {
  try { localStorage.setItem(COMPACT_HEAD_KEY, next ? '1' : '0') } catch { /* The choice still applies to this visit. */ }
  const apply = () => {
    flushSync(() => setCompact(next))
    window.dispatchEvent(new Event('bs:refit'))
  }
  if (prefersReducedMotion() || typeof document === 'undefined' || !document.startViewTransition) {
    apply()
    return
  }
  const root = document.documentElement
  root.classList.add('mtg-head-switching')
  const transition = document.startViewTransition(apply)
  const done = () => root.classList.remove('mtg-head-switching')
  transition.finished.then(done, done)
}

export default function MeetingDetail() {
  const { id } = useParams()
  const { liveRoomHostId } = useOutletContext() || {}
  const { pathname, state } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const sharedClipId = searchParams.get('clip')
  const time = searchParams.get('t')
  const rawMs = time == null ? NaN : Number(time)
  const startAtMs = Number.isSafeInteger(rawMs) && rawMs >= 0 ? rawMs : null
  const sourceAtMs = tabParam === 'transcript' ? startAtMs : null
  const sourceAnchor = useMemo(() => tabParam === 'transcript' ? readPassageAnchor(searchParams) : null, [searchParams, tabParam])
  useSyncExternalStore(subscribeTrail, trailVersion, trailVersion)
  const parent = trailFor(pathname).at(-1) || { to: WORKSPACE, label: 'Meeting workspace' }
  const back = { ...parent, label: parent.label === 'Meeting workspace' ? 'workspace' : parent.label }
  const toast = useToast()

  const [meeting, setMeeting] = useState(null)
  const [task, setTask] = useState(null)
  const [taskSaving, setTaskSaving] = useState(false)
  const [taskError, setTaskError] = useState('')
  const openTask = (line) => {
    setTaskError('')
    setTask({
      requestId: crypto.randomUUID(), title: '', owner: '', dueDate: '',
      context: line ? `${line.speaker}: ${line.text}`.slice(0, 2000) : '',
      atMs: line?.atMs,
    })
  }

  // Clip a decision or a transcript line to the Notes column on the Search page.
  const clipToSearchNotes = useCallback(async (note) => {
    try {
      await clipToNotes({ origin: 'meeting', sourceType: 'meeting', sourceId: id, sourceLabel: meeting?.title || 'Meeting', ...note })
      toast.success?.('Clipped to notes', 'Find it in the Notes column on Search.')
    } catch {
      toast.error?.('Could not clip', 'Notes are not available right now.')
    }
  }, [id, meeting?.title, toast])

  // Timed transcript lines; null for pasted or uploaded meetings, which keep the plain view.
  const transcriptSegments = useMemo(() => toSegments(meeting?.transcript_segments, { includeSourcePosition: true }), [meeting?.transcript_segments])
  const timedSegments = useMemo(() => toSegments(meeting?.transcript_segments, { requireTimestamp: true, includeSourcePosition: true }), [meeting?.transcript_segments])
  const summaryMoments = useMemo(() => toSummaryMoments(meeting?.summary_moments), [meeting?.summary_moments])
  // Timecodes next to decisions, key points and action items jump the transcript here.
  const [focusAtMs, setFocusAtMs] = useState(null)
  const [focusEventId, setFocusEventId] = useState(null)
  const [repairFocusPosition, setRepairFocusPosition] = useState(null)
  const [repairSelection, setRepairSelection] = useState(null)
  const [recapRepairVersion, setRecapRepairVersion] = useState(0)
  const [recapActionVersion, setRecapActionVersion] = useState(0)
  // A pressed playback timecode or recording marker loads the audio and plays from there.
  const playerRef = useRef(null)
  const [playingAtMs, setPlayingAtMs] = useState(null)
  const [audioPlaying, setAudioPlaying] = useState(false)
  // Compact header: title, playback and keys fold into one row so the content below gets the room.
  const [compactHead, setCompactHead] = useState(() => {
    try { return localStorage.getItem(COMPACT_HEAD_KEY) === '1' } catch { return false }
  })
  const keptRecording = canPlay(meeting?.recording_job)
  const uploadedAudioUrl = keptRecording ? undefined : meeting?.audio_file_url || undefined
  const playable = keptRecording || Boolean(uploadedAudioUrl)
  const recordingJob = toRecordingJob(meeting?.recording_job)
  const rebuildingTranscript = keptRecording && isRebuildingTranscript(recordingJob)
  const browserRecording = recordingJob && (recordingJob.source === 'browser'
    || (!recordingJob.source && !meeting?.recording_job?.botSessionId && recordingJob.mode))
  const roomRecording = recordingJob?.source === 'room'
  const roomOffsetMs = roomRecording ? recordingJob.roomOffsetMs ?? 0 : 0
  const roomRecordingDuration = roomRecording ? recordingJob.durationMs : null
  const audioTime = useCallback(atMs => {
    if (atMs == null) return null
    const relative = atMs - roomOffsetMs
    return relative >= 0 && (roomRecordingDuration === null || relative <= roomRecordingDuration) ? relative : null
  }, [roomOffsetMs, roomRecordingDuration])
  const canRebuildTranscript = keptRecording && browserRecording
  const [requestingTranscriptRebuild, setRequestingTranscriptRebuild] = useState(false)
  const rebuiltAt = recordingJob?.transcriptRebuiltAt
  const completionKey = `entomate:transcript-rebuilt:${id}`
  const [dismissedRebuild, setDismissedRebuild] = useState(null)
  const seenRebuild = useMemo(() => {
    try { return sessionStorage.getItem(completionKey) } catch { return null }
  }, [completionKey])
  const completionRevision = `${completionKey}:${rebuiltAt}`
  const showRebuildCompletion = Boolean(rebuiltAt && transcriptSegments?.length && !recordingJob?.transcriptRebuildAt
    && !recordingJob?.transcriptRebuildError && !requestingTranscriptRebuild && completionRevision !== dismissedRebuild && rebuiltAt !== seenRebuild)
  const dismissRebuildCompletion = () => {
    setDismissedRebuild(completionRevision)
    try { sessionStorage.setItem(completionKey, rebuiltAt) } catch { /* In-memory dismissal still applies. */ }
  }
  // A browser recording whose minutes are still being written: empty sections say so instead of "none".
  const minutesPending = ['transcribing', 'backup'].includes(recordingJob?.status)
  const jumpToTranscript = useCallback((atMs, play = true, eventId = null, position = null) => {
    setFocusAtMs(atMs)
    setFocusEventId(eventId)
    setRepairFocusPosition(position == null ? null : { id, position })
    const cue = audioTime(atMs)
    if (play && cue != null && playerRef.current?.isReady()) playerRef.current.playFrom(cue)
    // The transcript sits beside the content on desktop; on phone it is its own tab.
    if (window.matchMedia(PHONE_QUERY).matches) setTab('room')
  }, [audioTime, id])
  // A ▶ timecode or tape mark the user pressed: also loads the recording if needed, then plays from there.
  const playMoment = useCallback((atMs) => {
    const cue = audioTime(atMs)
    if (playable && cue != null && !playerRef.current?.isReady()) playerRef.current?.playFrom(cue)
    jumpToTranscript(atMs)
  }, [audioTime, playable, jumpToTranscript])
  const [tab, setTab] = useState(tabParam === 'transcript' ? 'room' : 'minutes')
  const isPhone = useMediaQuery(PHONE_QUERY)
  const [showIntel, setShowIntel] = useState(false)
  const [loading, setLoading] = useState(true)
  const [question, setQuestion] = useState('')
  const [askingQuestion, setAskingQuestion] = useState(false)
  const [answer, setAnswer] = useState(null)
  const [showCrm, setShowCrm] = useState(false)
  const [showShareModal, setShowShareModal] = useState(false)
  const [selectedChannel, setSelectedChannel] = useState('')
  const [sharing, setSharing] = useState(false)
  const [shareResult, setShareResult] = useState(null)
  const [calendarSyncing, setCalendarSyncing] = useState(false)

  // Inline edit state
  const [editingTitle, setEditingTitle] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editingSummary, setEditingSummary] = useState(false)
  const [editSummary, setEditSummary] = useState('')
  const [editingKeyPoints, setEditingKeyPoints] = useState(false)
  const [editKeyPoints, setEditKeyPoints] = useState('')
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState(null)

  const loadMeeting = useCallback(async (fresh = false) => {
    try {
      setLoading(true)
      const data = fresh ? await meetingsApi.get(id, { _noCache: true }) : await meetingsApi.get(id)
      setMeeting(data)
      setLoadError(null)
    } catch (error) {
      console.error('Failed to load meeting:', error)
      setLoadError(error)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    loadMeeting(Boolean(sourceAnchor))
  }, [loadMeeting, sourceAnchor])

  // "From last time": commitments from earlier meetings with the same people or series.
  // Re-read when the attendee list changes (speaker rename turns "Speaker 1" into a name).
  const [carryForward, setCarryForward] = useState(null)
  const attendeeKey = JSON.stringify(meeting?.attendees || [])
  const projectId = meeting?.project_id
  useEffect(() => {
    let cancelled = false
    meetingsApi.carryForward(id)
      .then((data) => { if (!cancelled) setCarryForward(data) })
      .catch(() => { if (!cancelled) setCarryForward(null) })
    return () => { cancelled = true }
  }, [id, attendeeKey, projectId])

  const currentMeeting = meeting?.id === id
  // A source citation cues the recording without autoplay.
  useEffect(() => {
    if (!currentMeeting || (sourceAtMs == null && !sourceAnchor)) return
    setFocusAtMs(sourceAtMs)
    setFocusEventId(null)
    setRepairFocusPosition(null)
    setPlayingAtMs(null)
    const cue = audioTime(sourceAtMs)
    if (playable && cue != null) playerRef.current?.cueAt(cue)
  }, [audioTime, currentMeeting, id, playable, sourceAnchor, sourceAtMs])

  useEffect(() => {
    if (!currentMeeting || !timedSegments || startAtMs == null || sourceAtMs != null) return
    const frame = requestAnimationFrame(() => jumpToTranscript(startAtMs))
    return () => cancelAnimationFrame(frame)
  }, [currentMeeting, id, jumpToTranscript, sourceAtMs, startAtMs, timedSegments])

  const meetingLoaded = Boolean(meeting)
  useEffect(() => {
    if (tabParam === 'notes' && meetingLoaded) {
      setTab('minutes')
      requestAnimationFrame(() => document.getElementById('meeting-notes-heading')?.scrollIntoView({ block: 'start' }))
    } else if (tabParam === 'transcript') setTab('room')
    else if (['followup', 'room', 'minutes'].includes(tabParam)) setTab(tabParam)
  }, [tabParam, meetingLoaded])
  const chooseTab = useCallback((value) => {
    setTab(value)
    const next = new URLSearchParams(searchParams)
    if (value === 'room') next.set('tab', 'transcript')
    else if (value === 'followup') next.set('tab', value)
    else next.delete('tab')
    if (value !== 'room' && (sourceAnchor || sourceAtMs != null)) {
      for (const param of ['t', 'rev', 'line', 'textAt', 'textLen']) next.delete(param)
    }
    setSearchParams(next, { replace: true, state })
  }, [searchParams, setSearchParams, sourceAnchor, sourceAtMs, state])

  // Follow-up email (Slate C "Letter"): drafted once the minutes are here.
  const hasMinutes = Boolean(meeting && (meeting.summary || asList(meeting.decisions).length || asList(meeting.actionItems).length))
  const followUp = useFollowUp(id, hasMinutes)

  // ?share=1 (list preview, row menu) opens Share recap once the meeting is here.
  useEffect(() => {
    if (!meeting || searchParams.get('share') !== '1') return
    setShowShareModal(true)
    const next = new URLSearchParams(searchParams)
    next.delete('share')
    setSearchParams(next, { replace: true, state })
  }, [meeting, searchParams, setSearchParams, state])

  // Browser tab title: "02 Meetings · <title> · Entomate" while the page is open.
  useEffect(() => {
    if (!meeting?.title) return
    const previous = document.title
    document.title = `${meeting.title} · 02 Meetings · Entomate`
    return () => { document.title = previous }
  }, [meeting?.title])

  // A browser recording being transcribed: re-read quietly (no spinner, no cache).
  const refreshMeeting = useCallback(async () => {
    try {
      cache.invalidate(`/meetings/${id}`)
      const data = await meetingsApi.get(id)
      setMeeting(data)
    } catch (error) {
      console.error('Failed to refresh meeting:', error)
    }
  }, [id])

  const handleRebuildTranscript = async () => {
    setRequestingTranscriptRebuild(true)
    try {
      await rebuildRecordingTranscript(id)
      await refreshMeeting()
    } catch (error) {
      toast.error('Could not rebuild the transcript', error.message)
    } finally {
      setRequestingTranscriptRebuild(false)
    }
  }

  const [replacingAudio, setReplacingAudio] = useState(false)
  const minutesRequest = useRef(null)
  const [writingLiveMinutes, setWritingLiveMinutes] = useState(false)
  const shouldWrite = state?.writeMinutes === true
  useEffect(() => {
    if (!shouldWrite || meeting?.id !== id || !meeting.transcript || meeting.summary || minutesRequest.current === id) return
    minutesRequest.current = id
    setWritingLiveMinutes(true)
    meetingsApi.reprocess(id).then(refreshMeeting).catch(() => {
      toast.error('Minutes are pending', 'The transcript was saved. Use Write the summary to try again.')
    }).finally(() => setWritingLiveMinutes(false))
  }, [id, meeting?.id, meeting?.summary, meeting?.transcript, refreshMeeting, shouldWrite, toast])

  // Overrule "No meeting": the minutes are written in full from the saved transcript.
  const confirmMeeting = async () => {
    setWritingLiveMinutes(true)
    try {
      await meetingsApi.reprocess(id, { confirmedMeeting: true })
      await refreshMeeting()
      void followUp.retry()
    } catch {
      toast.error('Minutes not written', 'The transcript is safe. Try again in a minute.')
    } finally {
      setWritingLiveMinutes(false)
    }
  }

  const saveTask = async (event) => {
    event.preventDefault()
    if (!task?.title.trim() || taskSaving) return
    setTaskSaving(true)
    setTaskError('')
    try {
      await meetingsApi.createAction(id, { ...task, dueDate: task.dueDate || undefined })
      setTask(null)
      await refreshMeeting()
      toast.success('Task created')
    } catch (error) {
      setTaskError(error.message)
    } finally {
      setTaskSaving(false)
    }
  }

  // Ask this meeting. The transcript's search field asks too, so this takes the text and says if it was answered.
  const askMeeting = async (text) => {
    const asked = String(text ?? '').trim()
    if (!asked || askingQuestion) return false
    try {
      setAskingQuestion(true)
      const result = await meetingsApi.ask(id, asked)
      setAnswer({ ...result, question: asked })
      return true
    } catch (error) {
      console.error('Failed to ask question:', error)
      toast.error('Error', 'That question could not be answered. Try again.')
      return false
    } finally {
      setAskingQuestion(false)
    }
  }
  const handleAskQuestion = async (e) => {
    e.preventDefault()
    if (await askMeeting(question)) setQuestion('')
  }

  // Send to CRM opens a drawer that shows exactly what goes before anything leaves.
  const handleSyncToCRM = () => {
    if (!meeting.actionItems?.length) {
      toast.info('Nothing to send', 'This meeting has no action items')
      return
    }
    setShowCrm(true)
  }

  // Summary templates per meeting type (audit rec 7). Rewriting replaces the
  // summary, key points and decisions, so it only runs from the explicit key.
  const [templates, setTemplates] = useState([])
  const [templatePick, setTemplatePick] = useState('')
  const [rewriting, setRewriting] = useState(false)
  useEffect(() => {
    meetingsApi.summaryTemplates?.()
      .then((r) => setTemplates(Array.isArray(r?.templates) ? r.templates : []))
      .catch(() => setTemplates([]))
  }, [])
  useEffect(() => { setTemplatePick(meeting?.summary_template || '') }, [meeting?.summary_template])
  const handleRewriteSummary = async (template = templatePick) => {
    if (rewriting || rebuildingTranscript || requestingTranscriptRebuild) return
    if (template) setTemplatePick(template)
    setRewriting(true)
    try {
      await meetingsApi.regenerateSummary(id, template || undefined)
      if (showRebuildCompletion) dismissRebuildCompletion()
      await refreshMeeting()
      toast.success('Rewritten', 'The summary was rewritten for this meeting type')
    } catch (err) {
      console.error('Failed to rewrite summary:', err)
      toast.error('Error', 'The summary could not be rewritten')
    } finally {
      setRewriting(false)
    }
  }

  // One export at a time. `origin` says which key started it, so only that key animates.
  const [exportJob, setExportJob] = useState({ origin: null, phase: 'idle' })
  const exportBusy = exportJob.phase === 'busy'
  const exportPhase = (origin) => (exportJob.origin === origin ? exportJob.phase : 'idle')
  const exportSettleRef = useRef(0)
  useEffect(() => () => window.clearTimeout(exportSettleRef.current), [])
  const exportName = meeting?.title?.trim().replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').slice(0, 100).replace(/[. ]+$/, '') || 'Meeting'
  const transcriptText = typeof meeting?.transcript === 'string' ? meeting.transcript : ''
  const hasTranscript = Boolean(transcriptSegments || transcriptText.trim())
  const handleExport = async (kind, format, origin = 'header') => {
    const documentName = kind === 'recap' ? 'Recap' : 'Transcript'
    window.clearTimeout(exportSettleRef.current)
    setExportJob({ origin, phase: 'busy' })
    let phase = 'done'
    try {
      await reportsApi.downloadMeetingDocument(id, kind, format, `${exportName} - ${documentName}.${format}`)
    } catch (err) {
      console.error('Failed to download meeting export:', err)
      toast.error('Error', `The ${kind} could not be downloaded`)
      phase = 'error'
    }
    // Hold the closing beat long enough to read, then settle back to rest.
    setExportJob({ origin, phase })
    exportSettleRef.current = window.setTimeout(() => setExportJob({ origin: null, phase: 'idle' }), phase === 'done' ? 1600 : 2400)
  }
  // The saved recording as one file. The server names it after the meeting and its day.
  const audioDownload = audioDownloadState(meeting?.recording_job, meeting?.audio_file_url)
  const handleAudioDownload = async (origin = 'header') => {
    window.clearTimeout(exportSettleRef.current)
    setExportJob({ origin, phase: 'busy' })
    let phase = 'done'
    try {
      const { name, url } = await recordingsApi.audioDownload(id)
      if (typeof url !== 'string' || !url) throw new Error('No download link')
      const link = document.createElement('a')
      link.href = url
      link.download = name || `${exportName}.webm`
      link.rel = 'noopener'
      document.body.appendChild(link)
      link.click()
      link.remove()
    } catch (err) {
      console.error('Failed to download meeting audio:', err)
      toast.error('Error', err?.message && err.message !== 'No download link' ? err.message : 'The audio could not be downloaded')
      phase = 'error'
    }
    setExportJob({ origin, phase })
    exportSettleRef.current = window.setTimeout(() => setExportJob({ origin: null, phase: 'idle' }), phase === 'done' ? 1600 : 2400)
  }
  const exportStatus = exportJob.phase === 'busy' ? 'Preparing the export'
    : exportJob.phase === 'done' ? 'Export downloaded'
      : exportJob.phase === 'error' ? 'The export failed' : ''

  const handlePostToChat = async () => {
    if (!selectedChannel) {
      setShareResult({ success: false, message: 'Choose a channel first.' })
      return
    }

    try {
      setSharing(true)
      setShareResult(null)
      const result = await integrationsApi.chat.postRecap(id, selectedChannel)
      setShareResult({
        success: true,
        message: `Posted to ${result.channelId || 'chat'}`,
        provider: result.provider
      })
      loadMeeting() // Reload to update posted status
      setTimeout(() => {
        setShowShareModal(false)
        setShareResult(null)
      }, 2000)
    } catch (error) {
      console.error('Failed to post to chat:', error)
      setShareResult({
        success: false,
        message: error.message || 'Failed to post recap'
      })
    } finally {
      setSharing(false)
    }
  }

  const openShareModal = () => {
    setShareResult(null)
    setShowShareModal(true)
  }

  // Inline edit handlers
  const startEditTitle = () => {
    setEditTitle(meeting.title || '')
    setEditingTitle(true)
  }

  const saveTitle = async () => {
    if (!editTitle.trim() || editTitle === meeting.title) {
      setEditingTitle(false)
      return
    }
    try {
      setSaving(true)
      await meetingsApi.update(id, { title: editTitle.trim() })
      setMeeting(prev => ({ ...prev, title: editTitle.trim() }))
      setEditingTitle(false)
      toast.success('Saved', 'Title updated')
    } catch (err) {
      toast.error('Error', 'Failed to update title')
    } finally {
      setSaving(false)
    }
  }

  const startEditSummary = () => {
    setEditSummary(meeting.summary || '')
    setEditingSummary(true)
  }

  const saveSummary = async () => {
    if (editSummary === meeting.summary) {
      setEditingSummary(false)
      return
    }
    try {
      setSaving(true)
      await meetingsApi.update(id, { summary: editSummary })
      setMeeting(prev => ({ ...prev, summary: editSummary }))
      setEditingSummary(false)
      toast.success('Saved', 'Summary updated')
    } catch (err) {
      toast.error('Error', 'Failed to update summary')
    } finally {
      setSaving(false)
    }
  }

  const startEditKeyPoints = () => {
    setEditKeyPoints((meeting.key_points || []).join('\n'))
    setEditingKeyPoints(true)
  }

  const saveKeyPoints = async () => {
    const points = editKeyPoints.split('\n').map(p => p.trim()).filter(Boolean)
    try {
      setSaving(true)
      const updated = await meetingsApi.update(id, { key_points: points })
      // The server recomputes transcript timecodes for edited key points.
      setMeeting(prev => ({ ...prev, key_points: points, summary_moments: updated?.summary_moments ?? null }))
      setEditingKeyPoints(false)
      toast.success('Saved', 'Key points updated')
    } catch (err) {
      toast.error('Error', 'Failed to update key points')
    } finally {
      setSaving(false)
    }
  }

  const handleAddToCalendar = async () => {
    try {
      setCalendarSyncing(true)
      await calendarApi.syncMeeting(id)
      toast.success('Synced', 'Meeting added to your calendar')
    } catch (err) {
      toast.error('Error', err.message || 'Failed to sync to calendar')
    } finally {
      setCalendarSyncing(false)
    }
  }

  // ── Tape: the meeting's length with its decisions and action items ──
  const lengthMs = meeting ? meetingLengthMs(meeting, transcriptSegments) : 0
  const decisions = asList(meeting?.decisions)
  const keyPoints = asList(meeting?.key_points)
  // Extra sections from the meeting-type template; empty ones stay hidden.
  const summarySections = (Array.isArray(meeting?.summary_sections) ? meeting.summary_sections : [])
    .filter((sec) => sec && typeof sec.title === 'string' && Array.isArray(sec.items) && sec.items.length > 0)
  const actionItems = meeting?.actionItems || []
  const decisionMarks = transcriptSegments
    ? decisions.flatMap((label, i) => (summaryMoments.decisions[i] != null ? [{ atMs: summaryMoments.decisions[i], label: `Decision: ${label}` }] : []))
    : []
  const actionMarks = transcriptSegments
    ? actionItems.flatMap((a) => (typeof a.transcript_at_ms === 'number' ? [{ atMs: a.transcript_at_ms, label: `Action: ${a.task_description}` }] : []))
    : []
  const moments = [...decisionMarks, ...actionMarks].map(m => m.atMs).sort((a, b) => a - b)
  const stepMoment = (dir) => {
    if (!moments.length) return
    const at = focusAtMs ?? (dir > 0 ? -1 : Infinity)
    const next = dir > 0 ? moments.find(m => m > at) : [...moments].reverse().find(m => m < at)
    jumpToTranscript(next ?? (dir > 0 ? moments[0] : moments[moments.length - 1]))
  }
  const showTape = !playable && Boolean(transcriptSegments && lengthMs > 0)
  const canRepairTranscript = currentMeeting && keptRecording && recordingJob.roomCapture === 'daily'
    && recordingJob.status === 'done' && Boolean(timedSegments?.length)

  // Phone always uses the compact header; desktop follows the collapse key.
  const headCompact = compactHead || isPhone
  const headToggle = (
    <Key
      iconOnly
      className="bs-mtg-head-toggle"
      aria-label={compactHead ? 'Expand header' : 'Compact header'}
      aria-pressed={compactHead}
      title={compactHead ? 'Expand header' : 'Compact header'}
      onClick={() => switchHead(setCompactHead, !compactHead)}
    >
      {compactHead ? <ChevronsDown aria-hidden="true" /> : <ChevronsUp aria-hidden="true" />}
    </Key>
  )
  // The compact header's playback: play/pause (with audio), the clock, the tape and moment steps.
  const miniAt = playable ? (playingAtMs ?? focusAtMs ?? 0) : (focusAtMs ?? 0)
  const miniTransport = (playable || showTape) && lengthMs > 0 && (
    <Display className="bs-mtg-mini" role="group" aria-label="Playback">
      {playable && (
        <Key size="sm" iconOnly onDisplay aria-label={audioPlaying ? 'Pause' : 'Play'} title={audioPlaying ? 'Pause' : 'Play'}
          onClick={() => playerRef.current?.toggle()}>
          {audioPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Key>
      )}
      <span className="bs-transport-clock bs-mtg-mini-clock" aria-live="off">
        <b>{formatClock(miniAt)}</b> / {formatClock(lengthMs)}
      </span>
      <Tape
        className="bs-mtg-mini-tape"
        durationMs={lengthMs}
        decisions={decisionMarks}
        actions={actionMarks}
        progress={Math.min(1, miniAt / lengthMs)}
        playhead
        onSeek={playable ? playMoment : jumpToTranscript}
        label={`Meeting tape: ${decisionMarks.length} decisions and ${actionMarks.length} action items. Choose one to jump there.`}
      />
      <Key size="sm" iconOnly onDisplay onClick={() => stepMoment(-1)} disabled={!moments.length} aria-label="Previous moment" title="Previous moment">◀◀</Key>
      <Key size="sm" iconOnly onDisplay onClick={() => stepMoment(1)} disabled={!moments.length} aria-label="Next moment" title="Next moment">▶▶</Key>
    </Display>
  )
  const repairSaved = (updated) => {
    setMeeting(prev => prev?.id === id ? { ...prev, ...updated } : prev)
    setRecapRepairVersion(value => value + 1)
    cache.invalidate(`/meetings/${id}`)
  }
  const reviewBleed = (marker, speaker) => {
    const transcriptStart = marker.startMs + roomOffsetMs
    const transcriptEnd = marker.endMs + roomOffsetMs
    const nearby = timedSegments.filter(line => line.atMs < transcriptEnd && (line.endMs ?? line.atMs + 2000) > transcriptStart)
    const focus = nearby.find(line => line.speaker === speaker) ?? nearby[0]
    const startMs = Math.max(0, marker.startMs - 2000)
    const endMs = Math.min(roomRecordingDuration, marker.endMs + 2000, startMs + 30_000)
    setRepairSelection({ meetingId: id, startMs, endMs })
    jumpToTranscript(focus?.atMs ?? transcriptStart, false, focus?.eventId, focus?.sourcePosition)
    setTab('room')
    if (!focus) requestAnimationFrame(() => document.getElementById('meeting-transcript')?.scrollIntoView({ block: 'nearest' }))
  }

  const anchorMatches = currentMeeting && sourceAnchor && (
    sourceAnchor.revision === meeting?.transcript_search_revision
    || (sourceAnchor.kind === 'segment' && meeting?.transcript_repair_revisions?.includes(sourceAnchor.revision))
  )
  const sourcePosition = anchorMatches && sourceAnchor?.kind === 'segment'
    && transcriptSegments?.some(line => line.sourcePosition === sourceAnchor.position) ? sourceAnchor.position : null
  const activeSourcePosition = repairFocusPosition?.id === id ? repairFocusPosition.position
    : (focusAtMs === sourceAtMs && !focusEventId ? sourcePosition : null)
  const displayedSegments = activeSourcePosition == null && sourceAtMs != null && timedSegments ? timedSegments : transcriptSegments
  const transcriptFocus = sourceAtMs != null && !timedSegments ? null : focusAtMs
  const plainPassage = useMemo(() => anchorMatches && sourceAnchor?.kind === 'text' && !transcriptSegments
    ? plainTextPassage(transcriptText, sourceAnchor.position, sourceAnchor.length) : null, [anchorMatches, sourceAnchor, transcriptSegments, transcriptText])
  const quoteRef = useRef(null)
  useEffect(() => {
    if (!plainPassage || tab !== 'room' || loading) return
    const frame = requestAnimationFrame(() => {
      quoteRef.current?.focus({ preventScroll: true })
      quoteRef.current?.scrollIntoView?.({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [loading, plainPassage, tab])

  if (loading) return <PageSkeleton page="meeting-detail" />

  // Signed out, offline or a server fault: the meeting may well exist, so say what failed.
  if (!meeting && loadError && loadError.response?.status !== 404) {
    return (
      <div>
        <MeetingNavigation back={back} />
        <TitleRule title="This meeting did not load" />
        <div className="bs-mtg-empty" role="alert">
          <p className="bs-h3">{loadError.message || 'Check your connection and try again.'}</p>
          <div className="flex flex-wrap gap-3">
            <Key onClick={() => loadMeeting(true)}>Try again</Key>
          </div>
        </div>
      </div>
    )
  }

  if (!meeting) {
    const notFound = (
      <div>
        <MeetingNavigation back={back} />
        <TitleRule title="Meeting not found" />
        <div className="bs-mtg-empty">
          <p className="bs-h3">It may have been deleted, or it belongs to another workspace.</p>
          <div className="flex flex-wrap gap-3">
            <Key onClick={refreshMeeting}>Check again</Key>
          </div>
        </div>
      </div>
    )
    // A bot meeting before its minutes exist: the live view, or the minutes being written.
    return <BotMeetingPending meetingId={id} onReady={refreshMeeting} notFound={notFound} />
  }

  const date = meetingDate(meeting)
  const people = asList(meeting.attendees)
  const meta = (
    <>
      {date.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}
      {' · '}
      {date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}
      {lengthMs > 0 && <> · {formatLength(lengthMs)}</>}
      {people.length > 0 && <> · {people.length} {people.length === 1 ? 'person' : 'people'}</>}
      {meeting.sentiment_label && <> · {meeting.sentiment_label}</>}
    </>
  )

  const title = editingTitle ? (
    <form
      className="bs-title-edit"
      onSubmit={(e) => { e.preventDefault(); saveTitle() }}
    >
      <label htmlFor="meeting-title-input" className="bs-sr">Meeting title</label>
      <input
        id="meeting-title-input"
        className="bs-title-input"
        value={editTitle}
        onChange={(e) => setEditTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') setEditingTitle(false) }}
        maxLength={255}
        autoFocus
        disabled={saving}
      />
    </form>
  ) : meeting.title

  // The Follow-up tab carries its state as a word ("Sends 15:05", "Sent").
  const followUpWord = followUp.data ? sendingView(followUp.data).tabWord : ''
  // Actions sit in Minutes beside the decisions; Ask and earlier meetings sit with the transcript.
  // On phone the transcript column becomes its own tab.
  const tabs = [
    { value: 'minutes', label: 'Minutes' },
    { value: 'room', label: 'Transcript & recording' },
    {
      value: 'followup',
      label: (
        <>Follow-up{followUpWord && <span className="bs-k bs-dt bs-fu-tabword">{followUpWord}</span>}</>
      ),
    },
  ]
  const activeTab = tab
  // The bot debrief links "action items" here: they now live in Minutes.
  const openTab = (value) => {
    chooseTab(value === 'actions' || value === 'notes' ? 'minutes' : value === 'transcript' ? 'room' : value)
    if (value === 'actions') requestAnimationFrame(() => document.getElementById('meeting-actions')?.scrollIntoView({ behavior: smoothScrollBehavior(), block: 'start' }))
    if (value === 'notes') requestAnimationFrame(() => document.getElementById('meeting-notes-heading')?.scrollIntoView({ block: 'start' }))
  }

  // On the Follow-up tab the primary key is Send now, until it has gone out.
  const followUpRow = followUp.data?.row
  const followUpPrimary = activeTab === 'followup' && followUpRow && !['sent', 'sending'].includes(followUpRow.status)
  // While the letter is being edited, its own Save is the one primary key.
  const followUpEditing = activeTab === 'followup' && followUp.editing
  const followUpBlocker = followUp.data ? sendBlocker(followUp.data) : 'Loading'

  const exportEntries = [
    { key: 'recap-pdf', label: 'Recap PDF', disabled: exportBusy, onSelect: () => handleExport('recap', 'pdf') },
    { key: 'recap-docx', label: 'Recap Word (.docx)', disabled: exportBusy, onSelect: () => handleExport('recap', 'docx') },
    { key: 'transcript-pdf', label: 'Transcript PDF', disabled: exportBusy || !hasTranscript, onSelect: () => handleExport('transcript', 'pdf') },
    { key: 'transcript-docx', label: 'Transcript Word (.docx)', disabled: exportBusy || !hasTranscript, onSelect: () => handleExport('transcript', 'docx') },
    ...(audioDownload ? [{
      key: 'audio', label: 'Audio',
      hint: audioDownload.ready ? undefined : audioDownload.reason,
      disabled: exportBusy || !audioDownload.ready,
      onSelect: () => handleAudioDownload(),
    }] : []),
  ]
  const moreMenu = (
    <>
      <Menu
        label="More actions"
        entries={[
          { key: 'rename', label: 'Rename', onSelect: startEditTitle },
          ...(canRebuildTranscript ? [{
            key: 'rebuild-transcript', label: 'Rebuild transcript from audio',
            disabled: requestingTranscriptRebuild || rebuildingTranscript || rewriting, onSelect: handleRebuildTranscript,
          }] : []),
          ...(browserRecording && ['done', 'failed'].includes(recordingJob.status) ? [{
            key: 'replace-audio', label: 'Replace audio with a file',
            disabled: rebuildingTranscript || requestingTranscriptRebuild || rewriting, onSelect: () => setReplacingAudio(true),
          }] : []),
          { key: 'cal', label: calendarSyncing ? 'Adding to calendar' : 'Add to calendar', disabled: calendarSyncing, onSelect: handleAddToCalendar },
          ...(meeting.transcript && templates.length > 0 ? [
            { kind: 'label', key: 'rw', label: rewriting ? 'Rewriting the summary' : 'Rewrite the summary as' },
            ...templates.map((t) => ({
              key: `t-${t.id}`,
              label: t.label,
              hint: t.id === (meeting.summary_template || '') ? 'Current' : undefined,
              disabled: rewriting || rebuildingTranscript || requestingTranscriptRebuild,
              onSelect: () => handleRewriteSummary(t.id),
            })),
          ] : []),
          // Phone: the compact header shows only this menu and the primary key, so the other keys live here.
          ...(isPhone ? [
            { key: 'crm', label: 'Send to CRM', onSelect: handleSyncToCRM },
            { kind: 'label', key: 'export', label: 'Export' },
            ...exportEntries,
          ] : []),
          { kind: 'label', key: 'more', label: 'Setup' },
          { key: 'intel', label: 'Intelligence profile', onSelect: () => setShowIntel(true) },
        ]}
      />
    </>
  )
  const primaryKeys = (
    <>
      {followUpEditing ? (
        <Key onClick={openShareModal}>Share recap</Key>
      ) : followUpPrimary ? (
        <>
          <Key onClick={openShareModal}>Share recap</Key>
          <Key
            variant="primary"
            onClick={followUp.send}
            disabled={followUp.busy !== null || Boolean(followUpBlocker)}
            title={followUpBlocker || undefined}
          >
            {followUp.busy === 'send' && <Loader2 className="animate-spin" aria-hidden="true" />}
            {followUp.busy === 'send' ? 'Sending' : isCorrection(followUpRow) ? 'Send corrected version' : 'Send now'}
          </Key>
        </>
      ) : (
        <Key variant="primary" onClick={openShareModal}>
          Share recap{meeting.chat_posted && <span className="bs-k">Posted</span>}
        </Key>
      )}
    </>
  )

  const actions = editingTitle ? (
    <>
      <Key onClick={() => setEditingTitle(false)} disabled={saving}>Cancel</Key>
      <Key variant="primary" onClick={saveTitle} disabled={saving}>
        {saving && <Loader2 className="animate-spin" aria-hidden="true" />}Save title
      </Key>
    </>
  ) : (
    <>
      {moreMenu}
      <Key icon={<ListChecks aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setShowIntel(true)}>Intelligence profile</Key>
      <Key onClick={handleSyncToCRM}>Send to CRM</Key>
      <span className="bs-sr" role="status">{exportStatus}</span>
      <Menu
        label="Export meeting"
        trigger={<ProgressLabel phase={exportPhase('header')} idle="Export" busy="Preparing" done="Downloaded" error="Export failed" />}
        entries={exportEntries}
      />
      {primaryKeys}
    </>
  )

  const answerView = answer && (
    <div className="bs-mtg-answer" aria-live="polite">
      <div className="bs-mtg-answer-head">
        {answer.question && <div className="bs-lbl">Q · {answer.question}</div>}
        <Key size="sm" aria-label="Dismiss answer" onClick={() => setAnswer(null)}><X aria-hidden="true" /></Key>
      </div>
      <p className="bs-para">{answer.answer}</p>
      {typeof answer.confidence === 'number' && (
        <div className="bs-why">
          <Signal tone="ai">Answer · {Math.round(answer.confidence * 100)}% confident</Signal>
        </div>
      )}
    </div>
  )

  // Timed transcript lines: one field searches and asks; speakers filter, rename and merge in one row.
  // `fill` (the Transcript tab) runs the list to the bottom of the window so only the transcript scrolls.
  const transcriptBody = (fill) => transcriptSegments ? (
    <div className="bs-transcript">
      {canRepairTranscript && <TranscriptRepair key={id} meetingId={id} durationMs={roomRecordingDuration}
        selection={repairSelection?.meetingId === id ? repairSelection : undefined}
        disabled={rebuildingTranscript || requestingTranscriptRebuild} onSaved={repairSaved}
        getBleedEdits={() => playerRef.current?.getBleedEdits()}
        onListen={(startMs, endMs) => playerRef.current?.playFrom(startMs, endMs)} />}
      <TranscriptPanel
        key={meeting.id}
        meetingId={meeting.id}
        segments={displayedSegments}
        fill={fill}
        onAsk={askMeeting}
        asking={askingQuestion}
        answer={answerView}
        focusAtMs={transcriptFocus}
        focusEventId={focusEventId}
        focusSourcePosition={activeSourcePosition}
        focusSource={sourceAtMs != null && sourceAtMs === transcriptFocus}
        playingAtMs={playable ? playingAtMs : null}
        onPlayFrom={playable ? (atMs) => {
          const cue = audioTime(atMs)
          if (cue != null) playerRef.current?.playFrom(cue)
        } : undefined}
        onPreviewSpeaker={playable ? (atMs, endMs) => {
          const cue = audioTime(atMs)
          if (cue != null) playerRef.current?.playFrom(cue, audioTime(endMs) ?? roomRecordingDuration ?? undefined)
        } : undefined}
        speakerEditsDisabled={rebuildingTranscript || requestingTranscriptRebuild}
        onClip={(line) => clipToSearchNotes({ kind: 'transcript', body: line.speaker ? `${line.speaker}: ${line.text}` : line.text, atMs: line.atMs })}
        onCreateTask={openTask}
        onRepaired={canRepairTranscript ? repairSaved : undefined}
        suggestions={meeting.recording_job?.speakerSuggestions}
        onRenamed={({ segments, transcript }) => {
          setMeeting(prev => ({ ...prev, transcript_segments: segments, transcript }))
          // The rename also moves attendees and action item owners on the server.
          cache.invalidate(`/meetings/${id}`)
          meetingsApi.get(id).then((fresh) => { if (fresh) setMeeting(fresh) }).catch(() => {})
        }}
      />
    </div>
  ) : (
    <div className="bs-transcript-plain">
      <pre>{plainPassage ? <>{plainPassage[0]}<mark ref={quoteRef} tabIndex={-1}>{plainPassage[1]}</mark>{plainPassage[2]}</> : transcriptText || 'No transcript yet.'}</pre>
    </div>
  )

  // A plain-text transcript has no search field, so Ask keeps its own box.
  const askbox = !transcriptSegments && (
      <section className="bs-mtg-askbox" aria-labelledby="meeting-ask-heading">
        <h3 id="meeting-ask-heading" className="bs-sr">Ask this meeting</h3>
        <form onSubmit={handleAskQuestion} className="bs-mtg-ask">
          <label htmlFor="meeting-ask-input" className="bs-sr">Question</label>
          <TextInput
            id="meeting-ask-input"
            placeholder="Ask this meeting…"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={askingQuestion}
          />
          <Key type="submit" disabled={askingQuestion || !question.trim()}>
            {askingQuestion ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
            Ask
          </Key>
        </form>
        {answerView}
      </section>
  )

  // The context column beside Minutes (desktop): earlier commitments, the transcript, ecosystem sync.
  const context = (
    <div className="bs-mtg-context">
      {askbox}
      <CarryForward data={carryForward} title="From earlier meetings" />
      <TalkTime segments={transcriptSegments} />
      {/* Transcript and sync stay in view while the minutes scroll (desktop). */}
      <div className="bs-mtg-follow">
      <section id="meeting-transcript" className="bs-mtg-transcript" aria-labelledby="meeting-transcript-heading">
        <Section
          id="meeting-transcript-heading"
          title="Transcript"
          level={3}
          aside={transcriptSegments
            ? <Signal tone={focusAtMs != null ? 'brand' : 'off'}>{focusAtMs != null ? `At ${formatClock(focusAtMs)}` : `${transcriptSegments.length} lines`}</Signal>
            : meeting.transcript ? <Signal tone="off">Plain text</Signal> : undefined}
        />
        {transcriptBody(false)}
      </section>
      <div className="bs-mtg-sync">
        <EcosystemSyncStatus meetingId={id} />
      </div>
      </div>
    </div>
  )


  return (
    <div className="bs-mtg bs-mtg-detail bs-meeting-workspace">
      <MeetingNavigation back={back} />
      {headCompact ? (
        // One row: title, a slim transport, then the keys. The full header is a key press away.
        <header className="bs-mtg-compact" data-testid="meeting-compact-head">
          <h1 className="bs-mtg-compact-title" title={meeting.title || 'Untitled meeting'}>{title}</h1>
          {miniTransport}
          <div className="bs-title-acts bs-mtg-compact-acts">
            {/* Phone is always compact: the ⋯ menu (which also holds Send to CRM and Export) and the primary key. */}
            {isPhone && !editingTitle ? <>{moreMenu}{primaryKeys}</> : <>{!isPhone && headToggle}{actions}</>}
          </div>
        </header>
      ) : (
        <TitleRule title={title} crumbs={<Breadcrumbs current={meeting.title || 'Untitled meeting'} />} meta={meta} actions={<>{headToggle}{actions}</>} />
      )}

      {/* While the minutes are written, RecordingStatus shows the loader with real stages for both engines. */}
      {!headCompact && toRecordingJob(meeting.recording_job)?.status !== 'transcribing' && (searchParams.get('debrief') || meeting.recording_job?.source === 'bot') && (
        <BotDebrief meetingId={meeting.id} forced={Boolean(searchParams.get('debrief'))} onOpenTab={openTab} onMinutesReady={refreshMeeting} onJump={playMoment} plays={playable} />
      )}

      <div className="bs-mtg-status-row">
        {writingLiveMinutes ? <Signal tone="brand">Writing meeting minutes</Signal>
          : <RecordingStatus meetingId={meeting.id} recordingJob={meeting.recording_job} recoveryUserId={liveRoomHostId} onRefresh={refreshMeeting} hasSummary={!!meeting.summary} hasTranscript={!!meeting.transcript} title={meeting.title} attendees={meeting.attendees} />}
        {recordingJob?.missedAudio && (
          <div className="bs-recstat" data-testid="meeting-missed-audio">
            <Signal tone="brand">Incomplete recording</Signal>
            <p className="bs-recstat-text">
              {formatClock(totalMissedMs(recordingJob.missedAudio))} of this meeting was not recorded, because the phone cut the microphone while Entomate was off screen.
              {' '}The minutes cover only what was heard. Missing at {recordingJob.missedAudio.map((part) => formatClock(part.atMs)).join(', ')} in the recording.
            </p>
          </div>
        )}
        {recordingJob?.importError && (
          <div className="bs-recstat" role="alert">
            <Signal tone="brand">Audio not replaced</Signal>
            <p className="bs-recstat-text">{recordingJob.importError} This meeting is unchanged.</p>
          </div>
        )}
        {meeting.meeting_held === false && !writingLiveMinutes && (
          <div className="bs-recstat">
            <Signal tone="off">No meeting</Signal>
            <p className="bs-recstat-text">Entomate heard only background talk, so it wrote no decisions, action items or follow-up email. The transcript is kept.</p>
            <Key onClick={confirmMeeting}>It was a meeting</Key>
          </div>
        )}
        {showRebuildCompletion && (
          <div className="bs-recstat" data-tone="live">
            <div role="status"><Signal tone="live">Transcript rebuilt · {transcriptSegments.length.toLocaleString()} {transcriptSegments.length === 1 ? 'line' : 'lines'}</Signal></div>
            <p className="bs-recstat-text">Use the rebuilt transcript to refresh the summary, key points and decisions.</p>
            <div className="flex flex-wrap items-center gap-2">
              <Key onClick={() => handleRewriteSummary()} disabled={rewriting}>
                {rewriting ? 'Rewriting summary…' : 'Rewrite summary'}
              </Key>
              <Key iconOnly aria-label="Dismiss transcript rebuild notice" onClick={dismissRebuildCompletion}><X aria-hidden="true" /></Key>
            </div>
          </div>
        )}
      </div>

      {currentMeeting && meeting.recording_job?.transcriptRepairCitations && meeting.created_by === liveRoomHostId && (
        <RecapReview key={`recap-review:${id}:${recapRepairVersion}`} meetingId={id}
          onSource={line => {
            jumpToTranscript(line.atMs, false, line.eventId, line.position)
            setTab('room')
          }}
          onApproved={kind => {
            if (kind === 'action') setRecapActionVersion(value => value + 1)
            void refreshMeeting()
          }} />
      )}
      {sharedClipId && (!keptRecording || recordingJob?.roomCapture !== 'daily') && (
        <p className="bs-mut" role="status">This clip is unavailable.</p>
      )}
      {/* The player stays mounted while the header is compact, so playback carries on; the row drives it. */}
      {playable && (
        <div className="bs-cell bs-mtg-player" hidden={headCompact}>
          <RecordingPlayer
            key={meeting.id}
            ref={playerRef}
            meetingId={meeting.id}
            audioUrl={uploadedAudioUrl}
            durationMs={meeting.recording_job?.durationMs || lengthMs}
            audioTracks={keptRecording && (browserRecording || roomRecording) ? recordingJob.audioTracks : undefined}
            roomRecording={roomRecording}
            cloudRoom={recordingJob?.roomCapture === 'daily'}
            sharedClipId={sharedClipId}
            gaps={keptRecording && (browserRecording || roomRecording) ? recordingJob.audioGaps : undefined}
            echoRanges={keptRecording && browserRecording ? recordingJob.echoRanges : undefined}
            waveformPeaks={keptRecording ? toWaveformPeaks(meeting.recording_job?.waveformPeaks) : null}
            waveformReplacement={rebuildingTranscript
              ? <DebriefLoader source={recordingRebuildSource(recordingJob, meeting.title, meeting.attendees)} />
              : undefined}
            transcriptSegments={roomRecording ? transcriptSegments?.flatMap(line => {
              const atMs = audioTime(line.atMs)
              return atMs == null ? [] : [{ ...line, atMs, endMs: line.endMs == null ? undefined : Math.min(roomRecordingDuration, line.endMs - roomOffsetMs) }]
            }) : transcriptSegments}
            onTime={atMs => setPlayingAtMs(atMs == null ? null : atMs + roomOffsetMs)}
            onPlayingChange={setAudioPlaying}
            decisions={roomRecording ? decisionMarks.flatMap(mark => {
              const atMs = audioTime(mark.atMs)
              return atMs == null ? [] : [{ ...mark, atMs }]
            }) : decisionMarks}
            actions={roomRecording ? actionMarks.flatMap(mark => {
              const atMs = audioTime(mark.atMs)
              return atMs == null ? [] : [{ ...mark, atMs }]
            }) : actionMarks}
            onMoment={atMs => playMoment(atMs + roomOffsetMs)}
            onReviewBleed={canRepairTranscript ? reviewBleed : undefined}
            onStepMoment={moments.length ? stepMoment : undefined}
            onAudioRemoved={keptRecording ? refreshMeeting : undefined}
          />
        </div>
      )}
      {meeting.action_items_require_approval && transcriptSegments && meeting.created_by === liveRoomHostId && (
        <LiveMeetingInsights key={`live-insights:${meeting.id}:${recapActionVersion}`} roomId={meeting.id}
          onSource={line => jumpToTranscript(line.atMs, false, line.id)} onTask={refreshMeeting} />
      )}
      {showTape && !headCompact && (
        <div className="bs-cell bs-mtg-tape">
          <Display className="bs-transport">
            <span className="bs-transport-reel bs-dt" aria-hidden="true" />
            <div className="bs-transport-main">
              <div className="bs-transport-head">
                <span className="bs-lbl bs-transport-legend">
                  <span className="bs-transport-word">Tape</span>
                  {decisionMarks.length > 0 && <span><span className="bs-transport-key d" aria-hidden="true" /> {decisionMarks.length === 1 ? 'decision' : 'decisions'}</span>}
                  {actionMarks.length > 0 && <span><span className="bs-transport-key a" aria-hidden="true" /> {actionMarks.length === 1 ? 'action item' : 'action items'}</span>}
                </span>
                <span className="bs-transport-clock" aria-live="polite">
                  <b>{formatClock(focusAtMs ?? 0)}</b> / {formatClock(lengthMs)}
                </span>
              </div>
              <Tape
                durationMs={lengthMs}
                decisions={decisionMarks}
                actions={actionMarks}
                progress={focusAtMs != null ? Math.min(1, focusAtMs / lengthMs) : 0}
                playhead={focusAtMs != null}
                onSeek={jumpToTranscript}
                label={`Meeting tape: ${decisionMarks.length} decisions and ${actionMarks.length} action items. Choose one to jump the transcript.`}
              />
            </div>
            <div className="bs-transport-keys">
              <Key size="sm" onDisplay onClick={() => stepMoment(-1)} disabled={!moments.length} aria-label="Previous moment">◀◀ Prev</Key>
              <Key size="sm" onDisplay onClick={() => stepMoment(1)} disabled={!moments.length} aria-label="Next moment">Next ▶▶</Key>
            </div>
          </Display>
        </div>
      )}

      <Grid className="bs-mtg-body">
        <Cell span={activeTab === 'room' ? 12 : 8}>
          <Tabs label="Meeting sections" idBase={TABS_ID} items={tabs} value={activeTab} onChange={chooseTab} />

          {activeTab === 'minutes' && (
            <TabPanel idBase={TABS_ID} value="minutes">
              {isPhone && <CarryForward data={carryForward} title="From earlier meetings" />}
              <div className="bs-mtg-block">
                <Section
                  title="Summary"
                  level={3}
                  aside={!editingSummary && !minutesPending && (
                    <div className="bs-title-keys">
                      <Key size="sm" aria-label="Intelligence profile for this summary" aria-haspopup="dialog" onClick={() => setShowIntel(true)}>Intelligence profile</Key>
                      <Key size="sm" onClick={startEditSummary}>Edit</Key>
                    </div>
                  )}
                />
                {editingSummary ? (
                  <div className="bs-mtg-edit">
                    <label htmlFor="meeting-summary-input" className="bs-sr">Summary</label>
                    <TextArea id="meeting-summary-input" rows={6} value={editSummary} onChange={(e) => setEditSummary(e.target.value)} disabled={saving} autoFocus />
                    <div className="bs-mtg-edit-keys">
                      <Key onClick={() => setEditingSummary(false)} disabled={saving}>Cancel</Key>
                      <Key onClick={saveSummary} disabled={saving}>
                        {saving && <Loader2 className="animate-spin" aria-hidden="true" />}Save summary
                      </Key>
                    </div>
                  </div>
                ) : meeting.summary ? (
                  <p className="bs-para">{meeting.summary}</p>
                ) : (
                  <p className="bs-para bs-mut">{minutesPending ? 'Being written. It appears here when it lands.' : 'No summary yet.'}</p>
                )}
                {rewriting && <p className="bs-mtg-none"><Signal tone="ai">Rewriting the summary</Signal></p>}
              </div>

              {summarySections.map((section) => (
                <div className="bs-mtg-block" key={section.title}>
                  <Section title={section.title} level={3} aside={String(section.items.length)} />
                  <ul className="bs-rows">
                    {section.items.map((item, index) => (
                      <li key={index} className="bs-row"><span className="bs-row-text">{item}</span></li>
                    ))}
                  </ul>
                </div>
              ))}

              <div className="bs-mtg-block">
                <Section
                  title="Decisions"
                  level={3}
                  aside={decisions.length > 0 ? `${decisions.length}${decisionMarks.length ? ' · on the tape' : ''}` : undefined}
                />
                {decisions.length === 0 ? (
                  <p className="bs-mtg-none">{minutesPending ? 'Being written.' : 'No decisions were recorded.'}</p>
                ) : (
                  <ul className="bs-rows">
                    {decisions.map((decision, index) => {
                      const at = transcriptSegments ? summaryMoments.decisions[index] : null
                      return (
                        <li key={index} className="bs-row bs-row-dec">
                          <span className="bs-tick" aria-hidden="true" />
                          <span className="bs-row-text">{decision}</span>
                          <TimecodeButton atMs={at} onJump={playMoment} label={decision} plays={playable} active={at != null && at === focusAtMs} />
                          <Key size="sm" className="bs-mtg-clip" onClick={() => clipToSearchNotes({ kind: 'decision', body: String(decision), atMs: at ?? null })} aria-label={`Clip decision to Search notes: ${decision}`}>+ Notes</Key>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              <section id="meeting-actions" className="bs-mtg-block" aria-labelledby="meeting-actions-heading">
                <Section id="meeting-actions-heading" title="Action items" level={3} aside={<Key size="sm" onClick={() => openTask()} icon={<Plus aria-hidden="true" />}>New task</Key>} />
                {actionItems.length === 0 ? (
                  <p className="bs-mtg-none">{minutesPending ? 'Being written.' : 'No action items were recorded.'}</p>
                ) : (
                  <ActionItemsList
                    items={actionItems}
                    meetingId={id}
                    onUpdate={refreshMeeting}
                    onJumpToTranscript={transcriptSegments ? playMoment : undefined}
                    timecodesPlay={playable}
                    focusAtMs={focusAtMs}
                  />
                )}
              </section>

              {(keyPoints.length > 0 || editingKeyPoints) && (
                <div className="bs-mtg-block">
                  <Section
                    title="Key points"
                    level={3}
                    aside={!editingKeyPoints && <Key size="sm" onClick={startEditKeyPoints}>Edit</Key>}
                  />
                  {editingKeyPoints ? (
                    <div className="bs-mtg-edit">
                      <label htmlFor="meeting-points-input" className="bs-lbl">One key point per line</label>
                      <TextArea id="meeting-points-input" rows={7} value={editKeyPoints} onChange={(e) => setEditKeyPoints(e.target.value)} disabled={saving} autoFocus />
                      <div className="bs-mtg-edit-keys">
                        <Key onClick={() => setEditingKeyPoints(false)} disabled={saving}>Cancel</Key>
                        <Key onClick={saveKeyPoints} disabled={saving}>
                          {saving && <Loader2 className="animate-spin" aria-hidden="true" />}Save key points
                        </Key>
                      </div>
                    </div>
                  ) : (
                    <ul className="bs-rows">
                      {keyPoints.map((point, index) => {
                        const at = transcriptSegments ? summaryMoments.keyPoints[index] : null
                        return (
                          <li key={index} className="bs-row">
                            <span className="bs-row-dash" aria-hidden="true">—</span>
                            <span className="bs-row-text">{point}</span>
                            <TimecodeButton atMs={at} onJump={playMoment} label={point} plays={playable} active={at != null && at === focusAtMs} />
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )}

              <section className="bs-mtg-block" aria-labelledby="meeting-notes-heading">
                <Section id="meeting-notes-heading" title="Notes" level={3} aside="Private unless you share with the team" />
                <div className="bs-skin bs-mtg-notes"><MeetingNotesPanel meetingId={id} /></div>
              </section>
              {isPhone && <TalkTime segments={transcriptSegments} />}
              {/* The context column is hidden on phone; its one-line sync status sits here instead. */}
              {isPhone && <div className="bs-mtg-sync"><EcosystemSyncStatus meetingId={id} /></div>}
            </TabPanel>
          )}

          {activeTab === 'room' && (
            <TabPanel idBase={TABS_ID} value="room">
              {(sourceAtMs != null || sourceAnchor) && <div className="bs-meeting-source-moment">
                <Signal tone="brand">{sourceAtMs != null ? `Source moment · ${formatClock(sourceAtMs)}` : 'Source passage'}</Signal>
                {playable && sourceAtMs != null && <Key size="sm" onClick={() => playMoment(sourceAtMs)}>Play source audio</Key>}
                {sourceAnchor && sourcePosition == null && !plainPassage
                  ? <span className="bs-mut">{sourceAtMs != null && (playable || timedSegments) ? 'The transcript changed or expired. Showing the saved time.' : 'This passage is no longer available in the transcript.'}</span>
                  : sourceAtMs != null && !timedSegments && <span className="bs-mut">A timed transcript is unavailable.</span>}
              </div>}
              {/* Full width: one field searches and asks, one speaker row, and only the list scrolls. */}
              <section id="meeting-transcript" className="bs-mtg-room" aria-label="Transcript">
                {askbox}
                {transcriptBody(true)}
              </section>
            </TabPanel>
          )}

          {activeTab === 'followup' && (
            <TabPanel idBase={TABS_ID} value="followup">
              {isPhone && <div className="bs-fu-phone-status"><FollowUpSending state={followUp} /></div>}
              <FollowUpLetter state={followUp} />
              {isPhone && <div className="bs-mtg-context bs-fu-phone-opts"><FollowUpOptions state={followUp} /></div>}
            </TabPanel>
          )}

        </Cell>

        {activeTab !== 'room' && <Cell span={4} rule>
          {!isPhone && (activeTab === 'followup' ? <FollowUpContext state={followUp} /> : context)}
        </Cell>}
      </Grid>

      <Drawer open={!!task} onClose={() => setTask(null)} dismissible={!taskSaving} label="New meeting task">
        {task && <form className="bs-meeting-lobby" onSubmit={saveTask}>
          <label className="bs-meeting-field"><span>Task</span><TextInput autoFocus value={task.title} onChange={e => setTask({ ...task, title: e.target.value })} maxLength={500} required /></label>
          <label className="bs-meeting-field"><span>Owner</span><TextInput value={task.owner} onChange={e => setTask({ ...task, owner: e.target.value })} maxLength={120} placeholder="Unassigned" /></label>
          <label className="bs-meeting-field"><span>Due date</span><TextInput type="date" value={task.dueDate} onChange={e => setTask({ ...task, dueDate: e.target.value })} /></label>
          {task.context && <p className="bs-meeting-caption"><b>{formatClock(task.atMs)}</b> {task.context}</p>}
          {taskError && <p role="alert" className="bs-meeting-error">{taskError}</p>}
          <Key variant="primary" type="submit" disabled={taskSaving || !task.title.trim()}>{taskSaving ? 'Creating task…' : 'Create task'}</Key>
        </form>}
      </Drawer>

      <AudioFileDrawer open={replacingAudio} onClose={() => setReplacingAudio(false)} meetingId={meeting.id}
        onSent={() => { setReplacingAudio(false); void refreshMeeting() }} />

      <CrmSendDrawer
        open={showCrm}
        onClose={() => setShowCrm(false)}
        items={meeting.actionItems || []}
        onSent={refreshMeeting}
      />

      <Drawer open={showIntel} onClose={() => setShowIntel(false)} label="Intelligence profile" className="bs-drawer-wide">
        <MeetingIntelligencePanel
          key={meeting.id}
          meetingId={meeting.id}
          meetingTitle={meeting.title}
          meetingDescription={meeting.description}
          canRewrite={Boolean(meeting.transcript) && !minutesPending && !writingLiveMinutes}
          onRewrite={async () => {
            await meetingsApi.regenerateSummary(id)
            await refreshMeeting()
          }}
        />
      </Drawer>

      {/* Share recap: a drawer on desktop, a sheet on phone */}
      <Drawer
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        label="Share recap"
        footer={(
          <>
            <Key onClick={() => setShowShareModal(false)} disabled={sharing}>Cancel</Key>
            <Key variant="primary" onClick={handlePostToChat} disabled={sharing || !selectedChannel}>
              {sharing && <Loader2 className="animate-spin" aria-hidden="true" />}
              {sharing ? 'Posting' : 'Post recap'}
            </Key>
          </>
        )}
      >
        <div className="bs-mtg-share">
          <h2 className="bs-h2">{meeting.title}</h2>
          <ShareLink key={meeting.id} meetingId={meeting.id} hasTranscript={Boolean(transcriptSegments)} />
          {meeting.chat_posted && (
            <Signal tone="mint">Posted to {meeting.posted_to_channels?.join(', ') || 'chat'}</Signal>
          )}
          <div className="bs-mtg-share-field">
            <span className="bs-lbl">Post to team chat</span>
            <p className="bs-sub">Posts the summary, decisions and action items to a channel. Private notes are never included.</p>
            <div className="bs-skin">
              <ChatChannelSelector
                selectedChannel={selectedChannel}
                onChannelSelect={setSelectedChannel}
                disabled={sharing}
                showStatus={true}
              />
            </div>
          </div>
          {shareResult && (
            <p role="status">
              <Signal tone={shareResult.success ? 'mint' : 'brand'}>{shareResult.success ? 'Posted' : 'Not posted'}</Signal>{' '}
              <span className="bs-sub">{shareResult.message}</span>
            </p>
          )}
          <div className="bs-mtg-share-field">
            <span className="bs-lbl">Email or download</span>
            <div className="bs-mtg-share-keys">
              <Key size="sm" onClick={() => { setShowShareModal(false); chooseTab('followup') }}>
                Email the people who were there
              </Key>
              <Key size="sm" onClick={() => handleExport('recap', 'pdf', 'share-pdf')} disabled={exportBusy}>
                <ProgressLabel phase={exportPhase('share-pdf')} idle="Download PDF" busy="Preparing PDF" done="Downloaded" error="Download failed" />
              </Key>
              <Key size="sm" onClick={() => handleExport('recap', 'docx', 'share-docx')} disabled={exportBusy}>
                <ProgressLabel phase={exportPhase('share-docx')} idle="Download Word (.docx)" busy="Preparing Word file" done="Downloaded" error="Download failed" />
              </Key>
            </div>
          </div>
        </div>
      </Drawer>
    </div>
  )
}

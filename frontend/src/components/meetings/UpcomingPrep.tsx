import React, { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Key, Section, Select, Signal, TextInput, cx } from '../bench'
import CarryForward, { type CarryForwardData } from './CarryForward'
import BriefControls from './BriefControls'
import MeetingProfileField from '../intelligence/MeetingProfileField'
import UpcomingFollowUp from './UpcomingFollowUp'
import { BookingStatus, ManualBooking, roomLabel } from '../bot/Booking'
import { SendToHostKey } from '../bot/BotDisplays'
import { hostHeadsUp } from '../../services/botView'
import { calendarApi, entoAiApi, meetingsApi } from '../../services/api'
import { tokensMatch, type EntoProposal } from '../EntoAssistant/ProposalCard'
import { requestMeetingBrief, requestThread } from '../EntoAssistant/threadSignal'
import { useOrgSafe } from '../../contexts/OrgContext'
import {
  FOLLOW_UP_WORD, MO, PLATFORM_LABEL, WD, botPlan, durationLabel, durationMin, followUpGuests, hostLetsIn, hostName, peopleLine, startDate, timeOf,
  type FollowUpPref, type UpcomingEvent,
} from '../../services/upcomingView'

/**
 * Meetings › Upcoming › one meeting (Slate pick 2026-12-25), in the order you
 * need it: what the bot will do, whether it will get in, this call's settings
 * (one line each, opened with Change), then what to know before you go in.
 */

export type Decide = (e: UpcomingEvent, d: 'skip' | 'join' | null) => void

/** One setting on one line; Change opens its controls under it. */
function SettingRow({ label, value, ask = false, defaultOpen = false, children }: {
  label: string; value: string; ask?: boolean; defaultOpen?: boolean; children: React.ReactNode
}): React.ReactElement {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <div className="bs-up-set">
      <div className="bs-up-set-ln">
        <span className="bs-up-set-k">{label}</span>
        <span className={cx('bs-up-set-v', ask && 'is-ask')}>{value}</span>
        <Key size="sm" aria-expanded={open} aria-controls={id} aria-label={open ? `Close ${label.toLowerCase()}` : `Change ${label.toLowerCase()}`} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Change'}</Key>
      </div>
      <div id={id} hidden={!open} className="bs-up-set-body">{children}</div>
    </div>
  )
}

export function BotKey({ event, autoJoinOn, busy, onDecide }: { event: UpcomingEvent; autoJoinOn: boolean; busy: boolean; onDecide: (e: UpcomingEvent, d: 'skip' | 'join' | null) => void }): React.ReactElement | null {
  const plan = botPlan(event, autoJoinOn)
  if (!plan.key || !event.key) return null
  const { label, decision } = plan.key
  return (
    <Key
      size="sm"
      disabled={busy}
      onClick={(ev) => { ev.stopPropagation(); onDecide(event, decision) }}
      aria-label={`${label === 'Skip' ? 'Skip the bot for' : 'Send the bot to'} ${event.title}`}
    >
      {label}
    </Key>
  )
}

const ARRIVAL_OPTIONS = Array.from({ length: 6 }, (_, n) => ({
  value: String(n),
  label: n === 0 ? 'At meeting start' : `${n} minute${n === 1 ? '' : 's'} early`,
}))

function BookingControls({ event, defaultLead, onBooked }: {
  event: UpcomingEvent; defaultLead: number; onBooked: () => void
}): React.ReactElement | null {
  const workspace = useOrgSafe() as { org: { id: string } | null; myRole: string | null } | null
  const [lead, setLead] = useState(String(defaultLead))
  const [proposal, setProposal] = useState<EntoProposal | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancelling = event.booking === 'schedule'

  if (!event.key || (workspace?.myRole && !['owner', 'admin'].includes(workspace.myRole))) return null
  if (['joining', 'in_call', 'completed', 'recording', 'in_waiting_room'].includes(event.botStatus ?? '')) return null
  if (event.booking === 'cancel' && ['pending', 'launching'].includes(event.botStatus ?? '')) return null
  if (!cancelling && !event.canSchedule) {
    return event.meetingLink && !event.allDay && startDate(event).getTime() > Date.now() && event.reason !== 'declined'
      ? <p className="bs-up-booking-note">To reserve a bot, its arrival time needs to be more than 10 minutes away.</p>
      : null
  }

  const prepare = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = await entoAiApi.calendarBookings.propose({
        eventKey: event.key,
        orgId: workspace?.org?.id,
        decision: cancelling ? 'cancel' : 'schedule',
        ...(!cancelling ? { leadMinutes: Number(lead) } : {}),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
      if (!res.ok || !res.proposal) throw new Error(res.error || 'Could not prepare that change.')
      setConfirmation('')
      setProposal(res.proposal)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const resolve = async (confirm: boolean): Promise<void> => {
    if (busy || !proposal || (confirm && !tokensMatch(proposal.confirmToken, confirmation))) return
    setBusy(true)
    setError('')
    try {
      const res = confirm
        ? await entoAiApi.calendarBookings.confirm(proposal.id, confirmation)
        : await entoAiApi.calendarBookings.reject(proposal.id)
      if (!res.ok) {
        if (res.proposal?.status && res.proposal.status !== 'proposed') setProposal(null)
        throw new Error(res.error || 'Could not save that change.')
      }
      setProposal(null)
      if (confirm) onBooked()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bs-up-booking">
      {proposal ? (
        <form className="bs-up-booking" onSubmit={(e) => { e.preventDefault(); void resolve(true) }}>
          <p>{proposal.summary}</p>
          <label className="bs-up-booking">
            <span>Type <strong>{proposal.confirmToken}</strong> to confirm</span>
            <TextInput value={confirmation} onChange={(e) => setConfirmation(e.target.value)} disabled={busy} />
          </label>
          <div className="bs-title-keys">
            <Key type="submit" variant="primary" disabled={busy || !tokensMatch(proposal.confirmToken, confirmation)}>Confirm</Key>
            <Key onClick={() => { void resolve(false) }} disabled={busy}>Dismiss</Key>
          </div>
        </form>
      ) : (
        <div className="bs-title-keys">
          {!cancelling && <Select label="Bot arrival" value={lead} onChange={setLead} options={ARRIVAL_OPTIONS} disabled={busy} />}
          <Key variant={cancelling ? undefined : 'primary'} disabled={busy} onClick={() => { void prepare() }}>
            {cancelling ? 'Cancel bot' : 'Schedule bot'}
          </Key>
        </div>
      )}
      {error && <p className="bs-up-booking-note" role="alert">{error}</p>}
    </div>
  )
}

function BotRoomChoice({ event, workspaceId, refresh }: { event: UpcomingEvent; workspaceId: string; refresh: () => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const rooms = event.roomLinks ?? []
  if (event.standaloneMeetingId) return null
  if (rooms.length < 2 && !event.seriesRoom && !event.roomMissing && !event.roomPending) return null
  const change = async (address: string) => {
    setSaving(true)
    setError('')
    try {
      await calendarApi.setBotRoom(workspaceId, event.key, address)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the bot room.')
    } finally {
      setSaving(false)
    }
  }
  const now = event.meetingLink ? roomLabel(event.meetingLink) : 'None chosen'
  return <SettingRow label="Room" value={event.roomPending ? 'Change pending' : event.roomMissing ? 'Choose again' : now}
    ask={event.roomMissing || event.roomPending} defaultOpen={event.roomMissing || event.roomPending}>
    {event.seriesRoom && <p>Series default · {event.seriesRoom.includes('meet.google.com/') ? 'Google Meet' : 'Zoom'} · {event.seriesRoom.split('/').pop()}</p>}
    <div role="group" aria-label="Bot room" className="bs-bot-field">
      {rooms.map(address => {
        const selected = address === event.meetingLink?.split('?')[0]
        return <Key key={address} aria-pressed={selected} variant={selected ? 'primary' : 'plain'}
          disabled={saving || !event.canSchedule} onClick={() => void change(address)}>
          {address.includes('meet.google.com/') ? 'Google Meet' : 'Zoom'} · {address.split('/').pop()}
        </Key>
      })}
    </div>
    <p role="status">{saving ? 'Saving room…' : event.roomPending
      ? `The room change is not confirmed yet. For now the bot is booked on ${event.bookedPlatform}.`
      : event.roomMissing ? 'Your selected room was removed. Choose another room.'
      : !event.canSchedule ? 'Room changes require more than 10 minutes before arrival.'
      : 'Changes this meeting only, not the series. A bot that is already booked moves to the new room.'}</p>
    {error && <p role="alert">{error}</p>}
  </SettingRow>
}

function UpcomingProfile({ workspaceId, eventKey }: { workspaceId: string; eventKey: string }) {
  const [saved, setSaved] = useState<string | null>(null)
  const [profileId, setProfileId] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState(false)

  useEffect(() => {
    let active = true
    calendarApi.getMeetingProfile(workspaceId, eventKey).then(({ profileId: next }) => {
      if (!active) return
      setSaved(next || '')
      setProfileId(next || '')
    }).catch(() => {
      if (active) setError('Could not load this meeting’s profile.')
    })
    return () => { active = false }
  }, [workspaceId, eventKey, attempt])

  const save = async () => {
    if (busy || saved === profileId) return
    setBusy(true)
    setError('')
    try {
      await calendarApi.setMeetingProfile(workspaceId, eventKey, profileId || null)
      setSaved(profileId)
      setUpdated(true)
    } catch (failure) {
      const response = (failure as { response?: { data?: { error?: string } } }).response
      setError(response?.data?.error || 'Could not save this meeting’s profile. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingRow label="Meeting profile" value={saved === null ? (error ? 'Not loaded' : 'Loading…') : saved ? 'Chosen for this meeting' : 'General'}>
    <section className="mip-upcoming-profile" aria-label="Meeting intelligence">
      {saved === null ? (
        error ? <Key size="sm" onClick={() => { setError(''); setAttempt(count => count + 1) }}>Retry profile setup</Key>
          : <p className="mip-launch-help" role="status">Loading intelligence profile…</p>
      ) : (
        <>
          <MeetingProfileField value={profileId} onChange={(next) => { setProfileId(next); setUpdated(false); setError('') }} disabled={busy} />
          <Key size="sm" disabled={busy || saved === profileId} onClick={() => { void save() }}>
            {busy ? 'Saving…' : 'Save for this meeting'}
          </Key>
          {updated && <p className="mip-launch-help" role="status">Profile saved for this meeting.</p>}
        </>
      )}
      {error && <p className="bs-up-booking-note" role="alert">{error}</p>}
    </section>
    </SettingRow>
  )
}

/** Will the bot get in: the booking checked with the provider, and whoever has to admit it. */
function GetIn({ event, autoJoinOn, canManage, botName, onHostTold }: {
  event: UpcomingEvent; autoJoinOn: boolean; canManage: boolean; botName?: string
  onHostTold: (e: UpcomingEvent, told: boolean) => void
}): React.ReactElement | null {
  const plan = botPlan(event, autoJoinOn)
  if (!plan.goes || plan.tone === 'live' || startDate(event).getTime() <= Date.now()) return null
  const asks = hostLetsIn(event, autoJoinOn)
  const message = hostHeadsUp(event.title, botName)
  return (
    <section className="bs-up-prep-sec" aria-label="Will it get in?">
      <Section title="Will it get in?" level={3} />
      {canManage && event.joinAt && <BookingStatus id={event.sessionId} at={event.joinAt} link={event.meetingLink} />}
      {!asks ? event.organizer === 'you' && <p className="bs-up-prep-people">You host this call, so you let the bot in when it asks.</p> : <>
        <p className="bs-up-prep-people">
          {event.hostToldAt
            ? `${hostName(event)} has to let the bot in. You copied the message on ${new Date(event.hostToldAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.`
            : `${hostName(event)} has to let the bot in, and has not been told yet. Send this message before the call.`}
        </p>
        <blockquote className="bs-up-msg">{message}</blockquote>
        <div className="bs-title-keys">
          <SendToHostKey text={message} onSent={() => onHostTold(event, true)}>{event.hostToldAt ? 'Copy again' : 'Copy message'}</SendToHostKey>
          <Key size="sm" onClick={() => onHostTold(event, !event.hostToldAt)}>{event.hostToldAt ? 'Mark as not told' : 'Mark as told'}</Key>
        </div>
      </>}
    </section>
  )
}

interface PrepProps {
  event: UpcomingEvent
  autoJoinOn: boolean
  busy: boolean
  defaultLead: number
  /** Opened from "Before these calls" to choose the follow-up. */
  openFollowUp: boolean
  onDecide: Decide
  onBooked: () => void
  onFollowUp: (e: UpcomingEvent, pref: FollowUpPref | null) => void
  onHostTold: (e: UpcomingEvent, told: boolean) => void
  openAssistant?: () => void
}

export default function UpcomingPrep({ event, autoJoinOn, busy, defaultLead, openFollowUp, onDecide, onBooked, onFollowUp, onHostTold, openAssistant }: PrepProps): React.ReactElement {
  const workspace = useOrgSafe() as { org: { id: string; settings?: { bot_name?: string } } | null; myRole: string | null } | null
  const [carry, setCarry] = useState<CarryForwardData | null>(null)
  const plan = botPlan(event, autoJoinOn)
  const d = startDate(event)
  const future = d.getTime() > Date.now()
  const orgId = workspace?.org?.id
  const canManage = ['owner', 'admin'].includes(workspace?.myRole ?? '')
  useEffect(() => {
    let live = true
    setCarry(null)
    const attendees = event.attendees.filter((a) => !a.self).map((a) => ({ name: a.name, email: a.email }))
    if (attendees.length === 0) return undefined
    meetingsApi.carryForwardPreview({ title: event.title, attendees, startsAt: d.toISOString() })
      .then((res: unknown) => { if (live) setCarry(res as CarryForwardData) })
      .catch(() => { /* the prep panel works without history */ })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, event.start])

  const rooms = event.roomLinks ?? []
  const showRoom = Boolean(orgId && canManage && event.key && !event.allDay && !event.standaloneMeetingId
    && (rooms.length > 1 || event.seriesRoom || event.roomMissing || event.roomPending))
  const showProfile = Boolean(!event.sharedCalendar && orgId && canManage && event.key && event.meetingLink && !event.allDay && event.reason !== 'declined' && future)
  const showFollowUp = Boolean((plan.goes || event.followUp) && future && event.key && !event.allDay
    && (followUpGuests(event).length > 0 || event.followUp?.recipients?.length))
  // Auto-join already sends this one, so booking it by hand only changes when it arrives.
  const canBook = !event.sharedCalendar && !event.standaloneMeetingId && !event.roomMissing
  const showArrival = canBook && canManage && plan.goes && !event.booking && Boolean(event.canSchedule && event.key)
  const booking = <BookingControls key={event.key ?? event.id} event={event} defaultLead={defaultLead} onBooked={onBooked} />
  const showBrief = !event.sharedCalendar && Boolean(openAssistant)
  const out = ['in_call', 'joining', 'recording', 'in_waiting_room'].includes(event.botStatus ?? '')

  return (
    <div className="bs-up-prep">
      <h2 className="bs-up-prep-h">{event.title}</h2>
      <p className="bs-up-prep-m">
        {WD[d.getDay()]} {d.getDate()} {MO[d.getMonth()]} · {timeOf(event)}{durationMin(event) ? ` · ${durationLabel(durationMin(event))}` : ''}{event.platform ? ` · ${PLATFORM_LABEL[event.platform]}` : ''}
      </p>
      {event.sharedCalendar && <p>Shared calendar · {event.sharedCalendar}</p>}
      <div className="bs-up-botbox">
        <div>
          <Signal tone={plan.tone}>{plan.word}</Signal>
          <p>{plan.goes && plan.tone !== 'live' && event.joinAt
            ? `${event.booking === 'schedule' && plan.word === 'Booking queued' ? 'Requested arrival' : 'Arrives'} ${timeOf({ ...event, start: event.joinAt })} · ${roomLabel(event.meetingLink)}`
            : plan.why}</p>
        </div>
        <BotKey event={event} autoJoinOn={autoJoinOn} busy={busy} onDecide={onDecide} />
      </div>
      {canBook && !showArrival && booking}
      {canManage && event.standaloneMeetingId && event.sessionId && event.joinAt && <ManualBooking key={event.sessionId}
        id={event.sessionId} title={event.manualTitle || event.title} link={event.meetingLink}
        at={event.joinAt} event={event} refresh={onBooked} />}
      {event.botSessionId && (out || ['completed', 'failed', 'timeout'].includes(event.botStatus ?? '')) && (
        <p className="bs-title-keys">
          {out && <Link className="bs-key sm" to={`/bot/live/${event.botSessionId}`}>See the bot</Link>}
          {event.botMeetingId && <Link className="bs-key sm" to={`/meetings/${event.botMeetingId}`}>{event.botStatus === 'completed' ? 'Open the minutes' : 'Open meeting'}</Link>}
        </p>
      )}
      <GetIn event={event} autoJoinOn={autoJoinOn} canManage={canManage} botName={workspace?.org?.settings?.bot_name} onHostTold={onHostTold} />
      {(showArrival || showRoom || showProfile || showFollowUp) && (
        <section className="bs-up-prep-sec" aria-label="Settings for this call">
          <Section title="Settings for this call" level={3} />
          {showArrival && <SettingRow label="Arrives" value={event.joinAt ? timeOf({ ...event, start: event.joinAt }) : timeOf(event)}>{booking}</SettingRow>}
          {showRoom && orgId && <BotRoomChoice key={`${event.key}:${event.roomMissing}`} event={event} workspaceId={orgId} refresh={onBooked} />}
          {showProfile && orgId && event.key && <UpcomingProfile key={`${orgId}:${event.key}`} workspaceId={orgId} eventKey={event.key} />}
          {showFollowUp && (
            <SettingRow key={`follow-up:${event.key}`} label="Follow-up email" value={event.followUp ? FOLLOW_UP_WORD[event.followUp.mode] : 'Not set'} ask={!event.followUp} defaultOpen={openFollowUp}>
              <UpcomingFollowUp event={event} onSaved={(pref) => onFollowUp(event, pref)} />
            </SettingRow>
          )}
        </section>
      )}
      {(showBrief || event.attendees.length > 0) && (
        <section className="bs-up-prep-sec" aria-label="Before you go in">
          <Section title="Before you go in" level={3} />
          {event.attendees.length > 0 && <p className="bs-up-prep-people">With {peopleLine(event, 12)}</p>}
          <CarryForward data={carry} title="Open from last time" limit={5} />
          {showBrief && openAssistant && <BriefControls key={event.id} event={event}
            onBrief={() => { requestMeetingBrief(event.id, event.title); openAssistant() }}
            onOpenThread={(threadId) => { requestThread(threadId); openAssistant() }}
          />}
        </section>
      )}
      {(event.meetingLink || event.htmlLink) && (
        <div className="bs-title-keys">
          {event.meetingLink && <a className="bs-key" href={event.meetingLink} target="_blank" rel="noopener noreferrer">Join meeting ↗</a>}
          {event.htmlLink && <a className="bs-key" href={event.htmlLink} target="_blank" rel="noopener noreferrer">Open in calendar ↗</a>}
        </div>
      )}
    </div>
  )
}

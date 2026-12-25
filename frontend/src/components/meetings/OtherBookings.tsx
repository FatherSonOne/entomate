import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Drawer, Key, Section, Signal } from '../bench'
import { BookingStatus, ManualBooking, arrivalLabel, roomLabel } from '../bot/Booking'
import { useOrgSafe } from '../../contexts/OrgContext'
import { botsApi } from '../../services/api'
import { PLATFORM_LABEL, otherBookings, type BotBooking, type UpcomingEvent } from '../../services/upcomingView'

/**
 * Upcoming › "Other bookings": bots booked by hand, or by someone else in the
 * workspace, for meetings that are not on this person's calendar. Owners and
 * admins only, as on the server. Nothing shows when there are none.
 */

const titleOf = (b: BotBooking): string => b.title || `${PLATFORM_LABEL[b.platform]} meeting`

/** `version` asks the server again, e.g. after coming back to the page. */
export default function OtherBookings({ events, version }: { events: UpcomingEvent[]; version: string }): React.ReactElement | null {
  const workspace = useOrgSafe() as { org: { id: string } | null; myRole: string | null } | null
  const orgId = ['owner', 'admin'].includes(workspace?.myRole ?? '') ? workspace?.org?.id : undefined
  const [bookings, setBookings] = useState<BotBooking[]>([])
  const [failed, setFailed] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const refresh = (): void => setAttempt((n) => n + 1)

  useEffect(() => {
    if (!orgId) return undefined
    let active = true
    setFailed(false)
    botsApi.scheduled(orgId)
      .then((res: unknown) => { if (active) setBookings((res as { sessions?: BotBooking[] }).sessions ?? []) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [orgId, version, attempt])

  const rows = otherBookings(bookings, events)
  const open = rows.find((b) => b.id === openId) ?? null
  if (!orgId) return null
  if (failed) return <p className="bs-bot-note" role="alert">Bots booked outside your calendar could not be loaded. <Key size="sm" onClick={refresh}>Try again</Key></p>
  if (rows.length === 0) return null

  return (
    <section className="bs-up-other" aria-label="Other bookings">
      <Section title="Other bookings" level={3} aside={<span className="bs-lbl">Not on your calendar</span>} />
      {rows.map((b) => (
        <button type="button" className="bs-schedule-row" key={b.id} onClick={() => setOpenId(b.id)}>
          <span><strong>{titleOf(b)}</strong><small>{PLATFORM_LABEL[b.platform]} · {b.mine ? 'Booked by you' : 'Booked by a teammate'}</small></span>
          <time dateTime={b.join_at}>{arrivalLabel(b.join_at)}</time>
          <Signal tone="mint">{b.status === 'joining' ? 'Joining' : Date.parse(b.join_at) < Date.now() ? 'Check status' : 'Bot booked'}</Signal>
        </button>
      ))}
      <Drawer open={Boolean(open)} onClose={() => setOpenId(null)} label="Bot booking">
        {open && (
          <div key={open.id} className="bs-up-prep">
            <h2 className="bs-up-prep-h">{titleOf(open)}</h2>
            <p className="bs-up-prep-m">{arrivalLabel(open.join_at)} · {PLATFORM_LABEL[open.platform]}</p>
            <p className="bs-up-room">{roomLabel(open.meeting_url)}</p>
            <BookingStatus id={open.id} link={open.meeting_url} at={open.join_at} />
            {open.mine && !open.calendar_event_key
              ? <ManualBooking id={open.id} title={titleOf(open)} link={open.meeting_url} at={open.join_at} event={null} refresh={refresh} />
              : !open.mine && <p className="bs-bot-note">Booked by someone else in this workspace. They can change it.</p>}
            <p><Link className="bs-key sm" to={`/meetings/${open.meeting_id}`}>Open the meeting</Link></p>
          </div>
        )}
      </Drawer>
    </section>
  )
}

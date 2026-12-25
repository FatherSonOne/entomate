/**
 * "Send a bot" on Meetings and Today: the send panel, over the page you are on.
 * A bot sent now opens on the Bot page; a booking opens its meeting page.
 */

import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Drawer, Key } from '../bench'
import SendBotForm from './SendBotForm'

/**
 * Where to go after a send: watch the bot that just left, or the booking.
 * @param {{ sessionId?: string, meetingId: string, scheduled: boolean }} sent
 */
export const afterLaunch = ({ sessionId, meetingId, scheduled }) => (
  sessionId && !scheduled ? `/bot/live/${sessionId}` : `/meetings/${meetingId}`
)

export default function SendBotKey({ size, onDisplay, variant, children = 'Send a bot' }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Key size={size} variant={variant} onDisplay={onDisplay} onClick={() => setOpen(true)}>{children}</Key>
      <Drawer open={open} onClose={() => setOpen(false)} label="Send a bot">
        <SendBotForm onLaunched={(sent) => { setOpen(false); navigate(afterLaunch(sent)) }} />
      </Drawer>
    </>
  )
}

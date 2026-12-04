/**
 * "Send a bot" on Meetings and Today. Desktop opens Tools › Bot (direction B).
 * Phone opens the send form in a sheet, and a launch opens the meeting page,
 * which shows the bot live (direction A).
 */

import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Drawer, Key, useMediaQuery, PHONE_QUERY } from '../bench'
import SendBotForm from './SendBotForm'

export default function SendBotKey({ size, onDisplay, variant, children = 'Send or schedule bot' }) {
  const navigate = useNavigate()
  const isPhone = useMediaQuery(PHONE_QUERY)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Key size={size} variant={variant} onDisplay={onDisplay} onClick={() => (isPhone ? setOpen(true) : navigate('/bot/send'))}>{children}</Key>
      {isPhone && (
        <Drawer open={open} onClose={() => setOpen(false)} label="Send or schedule bot" hideEscHint>
          <SendBotForm onLaunched={({ sessionId, meetingId, scheduled }) => {
            setOpen(false)
            navigate(sessionId && !scheduled ? `/bot/live/${sessionId}` : `/meetings/${meetingId}`)
          }} />
        </Drawer>
      )}
    </>
  )
}

import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Drawer, Section } from '../bench'
import CalendarAutoJoinSettings from '../settings/CalendarAutoJoinSettings'
import BotNameSetting from './BotNameSetting'
import PushSetting from './PushSetting'

/** Everything about the bot that is set once: its name, auto-join, and notifications on this device. */
export default function BotSetup({ open, onClose, orgId, canManage }: { open: boolean; onClose: () => void; orgId: string; canManage: boolean }): React.ReactElement {
  const navigate = useNavigate()
  return (
    <Drawer open={open} onClose={onClose} label="Bot setup">
      <div className="bs-bot-setup">
        {canManage && <>
          <section aria-label="Name">
            <Section title="Name" level={3} />
            <BotNameSetting orgId={orgId} />
          </section>
          <section aria-label="Auto-join">
            <Section title="Auto-join" level={3} />
            <CalendarAutoJoinSettings onManageCalendar={() => navigate('/settings', { state: { section: 'calendar' } })} />
          </section>
        </>}
        <section aria-label="Notifications">
          <Section title="Notifications" level={3} />
          <PushSetting />
        </section>
      </div>
    </Drawer>
  )
}

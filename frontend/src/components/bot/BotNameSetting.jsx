/**
 * The bot's name in meetings, for the whole workspace. Hosts admit a name they
 * recognise; blank goes back to Meet Mate. Owners and admins only (the Bot page
 * shows this to them alone).
 */

import React, { useEffect, useState } from 'react'
import { Key, TextInput } from '../bench'
import { botsApi } from '../../services/api'

const MAX = 40

export default function BotNameSetting({ orgId }) {
  const [saved, setSaved] = useState(null)
  const [defaultName, setDefaultName] = useState('Meet Mate')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)

  useEffect(() => {
    if (!orgId) return undefined
    let live = true
    botsApi.getName(orgId)
      .then((res) => {
        if (!live) return
        setSaved(res?.name || 'Meet Mate')
        setDefaultName(res?.defaultName || 'Meet Mate')
        setValue(res?.name && res.name !== res.defaultName ? res.name : '')
      })
      .catch(() => { if (live) setSaved('Meet Mate') })
    return () => { live = false }
  }, [orgId])

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    setNote(null)
    try {
      const res = await botsApi.setName(orgId, value.trim())
      setSaved(res?.name || defaultName)
      setNote({ ok: true, text: `Saved. New bots join as “${res?.name || defaultName}”.` })
    } catch (err) {
      setNote({ ok: false, text: err?.response?.data?.message || 'The name could not be saved. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  const unchanged = (value.trim() || defaultName) === saved
  return (
    <form className="bs-bot-name" onSubmit={save} noValidate>
      <label className="bs-bot-field">
        <span className="bs-lbl">Bot name in meetings</span>
        <TextInput
          value={value}
          maxLength={MAX}
          placeholder={defaultName}
          onChange={(e) => setValue(e.target.value)}
          aria-describedby="bs-bot-name-hint"
        />
        <span id="bs-bot-name-hint" className="bs-bot-hint">
          What the host sees in the lobby. Blank uses {defaultName}. Applies to bots sent from now on.
        </span>
      </label>
      <Key type="submit" disabled={busy || saved == null || unchanged}>{busy ? 'Saving' : 'Save name'}</Key>
      {note && <p className={`bs-bot-note${note.ok ? '' : ' bs-bot-err'}`} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    </form>
  )
}

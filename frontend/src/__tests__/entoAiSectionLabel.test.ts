import { describe, test, expect, vi } from 'vitest'

// EAI-02c slice 4 fix: on /assistant/history the panel said "Working in Dashboard".
vi.mock('../services/api', () => ({
  meetingsApi: {}, tasksApi: {}, projectsApi: {}, calendarApi: {}, workflowsApi: {}, assistantApi: {}, entoAiApi: {},
  dashboardApi: { getSummary: vi.fn(), getOverdue: vi.fn() },
}))
import { dashboardApi } from '../services/api'
import { resolveSection, getSectionLabel, loadSectionData } from '../services/entoAssistantService'
import { readGuideTopic } from '../components/EntoAssistant/useAssistantContext'

describe('the AI conversations page as a panel section', () => {
  test('resolves to its own section and label', () => {
    expect(resolveSection('/assistant/history')).toBe('assistant')
    expect(getSectionLabel('assistant')).toBe('AI conversations')
    expect(getSectionLabel(resolveSection('/nowhere'))).toBe('Dashboard')
  })

  test('loads no dashboard data for the chip', async () => {
    expect(await loadSectionData('assistant')).toEqual({})
    expect(dashboardApi.getSummary).not.toHaveBeenCalled()
  })
})

test('uses the chapter at the top and the subsection at the reading position', () => {
  const reader = document.createElement('div')
  reader.innerHTML = '<article data-guide-section="settings" data-guide-title="Settings"><div data-guide-anchor="set-appearance" data-guide-title="Appearance"></div></article>'
  Object.defineProperties(reader, { clientHeight: { value: 500 }, scrollHeight: { value: 1500 } })
  const topic = reader.querySelector('[data-guide-anchor]')!
  const bounds = vi.spyOn(topic, 'getBoundingClientRect').mockReturnValue({ top: 250 } as DOMRect)
  expect(readGuideTopic(reader)).toEqual({ sectionId: 'settings', anchor: undefined, title: 'Settings' })
  reader.scrollTop = 240
  bounds.mockReturnValue({ top: 10 } as DOMRect)
  expect(readGuideTopic(reader)).toEqual({ sectionId: 'settings', anchor: 'set-appearance', title: 'Appearance' })
  reader.replaceChildren()
  expect(readGuideTopic(reader)).toBeNull()
})

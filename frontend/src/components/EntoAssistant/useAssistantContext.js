/**
 * useAssistantContext — loads section-specific data when the AI panel opens
 */
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import {
  resolveSection,
  getSectionLabel,
  getSectionSummary,
  loadSectionData,
} from '../../services/entoAssistantService'

export function readGuideTopic(reader) {
  const article = reader?.querySelector('[data-guide-section]')
  if (!article) return null

  const start = reader.getBoundingClientRect().top + Math.min(64, reader.clientHeight / 5)
  const atEnd = reader.scrollTop > 0 && reader.scrollHeight - reader.clientHeight - reader.scrollTop <= 2
  // Use the heading near the top, or the last one when the reader can't scroll further.
  const active = Array.from(article.querySelectorAll('[data-guide-anchor]')).reverse().find((topic) =>
    atEnd || topic.getBoundingClientRect().top <= start)
  return {
    sectionId: article.dataset.guideSection,
    anchor: active?.dataset.guideAnchor,
    title: (active || article).dataset.guideTitle,
  }
}

export default function useAssistantContext(isOpen) {
  const location = useLocation()
  const [context, setContext] = useState({ section: 'dashboard', sectionLabel: 'Dashboard', data: {} })
  const [sectionSummary, setSectionSummary] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [guideTopic, setGuideTopic] = useState(null)
  // The section whose data has arrived (or failed) since the panel opened; null while closed.
  const [loadedFor, setLoadedFor] = useState(null)
  const cancelRef = useRef(false)

  const section = resolveSection(location.pathname)
  const sectionLabel = getSectionLabel(section)

  useLayoutEffect(() => {
    setGuideTopic(isOpen && section === 'guide' ? readGuideTopic(document.querySelector('[data-guide-reader]')) : null)
  }, [isOpen, section, location.key])

  useEffect(() => {
    // Always keep section updated even when closed
    setContext(prev => ({ ...prev, section, sectionLabel }))
  }, [section, sectionLabel])

  useEffect(() => {
    if (!isOpen) {
      // Clear data when panel closes to free memory
      setContext(prev => ({ ...prev, data: {} }))
      setSectionSummary('')
      setLoadedFor(null)
      return
    }

    cancelRef.current = false
    setIsLoading(true)

    loadSectionData(section).then(data => {
      if (cancelRef.current) return
      setContext(prev => ({ ...prev, section, sectionLabel, data }))
      setSectionSummary(getSectionSummary(section, data))
      setIsLoading(false)
      setLoadedFor(section)
    }).catch(() => {
      if (cancelRef.current) return
      setIsLoading(false)
      setLoadedFor(section)
    })

    return () => { cancelRef.current = true }
  }, [isOpen, section, sectionLabel])

  const isReady = loadedFor === section

  return { context, section, sectionSummary, sectionLabel, guideTopic, isLoading, isReady }
}

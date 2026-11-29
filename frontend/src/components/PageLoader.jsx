import React from 'react'
import PageSkeleton from './PageSkeleton'
import { useBoot } from '../services/bootProgress'

// A destination outside the shell, or a shell that is still waiting for access.
export default function PageLoader({ page, label }) {
  const { covering } = useBoot()
  return (
    <div aria-hidden={covering || undefined}>
      <PageSkeleton page={page} label={label} standalone />
    </div>
  )
}

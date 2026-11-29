import React from 'react'

const guidePdf = '/assets/entomate-users-guide.pdf'

interface GuidePdfLinksProps {
  viewClassName: string
  downloadClassName: string
  compact?: boolean
}

export default function GuidePdfLinks({ viewClassName, downloadClassName, compact = false }: GuidePdfLinksProps) {
  return (
    <>
      <a className={viewClassName} href={guidePdf} target="_blank" rel="noopener" aria-label={compact ? 'View PDF (opens in a new tab)' : undefined}>
        {compact ? 'View PDF' : 'View guide PDF (opens in a new tab)'}
      </a>
      <a className={downloadClassName} href={guidePdf} download>{compact ? 'Download PDF' : 'Download guide PDF'}</a>
    </>
  )
}

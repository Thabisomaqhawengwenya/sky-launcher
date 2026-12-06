import { useMemo, useState } from 'react'
import {
  LEGAL_AUTHOR,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_SECTIONS,
  type LegalSection
} from '../data/legalPolicies'

type LegalModalProps = {
  onClose: () => void
}

type LegalTab = 'all' | LegalSection['id']

export function LegalModal({ onClose }: LegalModalProps): React.JSX.Element {
  const [tab, setTab] = useState<LegalTab>('all')

  const totalWords = useMemo(() => {
    return LEGAL_SECTIONS.reduce(
      (sum, section) =>
        sum +
        section.paragraphs.reduce(
          (inner, paragraph) => inner + paragraph.trim().split(/\s+/).length,
          0
        ),
      0
    )
  }, [])

  const visibleSections = useMemo(() => {
    if (tab === 'all') return LEGAL_SECTIONS
    return LEGAL_SECTIONS.filter((section) => section.id === tab)
  }, [tab])

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Terms, Anti-Piracy, and Privacy Policies"
      onClick={onClose}
    >
      <div className="console-sheet legal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Terms, Anti-Piracy &amp; Privacy Policies</h2>
            <p className="legal-meta">
              Effective {LEGAL_EFFECTIVE_DATE} · Authored by {LEGAL_AUTHOR} ·{' '}
              {totalWords.toLocaleString()} words
            </p>
          </div>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Close">
            Esc / B
          </button>
        </div>

        <div className="legal-tabs" role="tablist" aria-label="Policy sections">
          {(
            [
              ['all', 'All Policies'],
              ['terms', 'Terms & Conditions'],
              ['piracy', 'Anti-Piracy Policy'],
              ['privacy', 'Privacy Policy']
            ] as [LegalTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`seg-btn ${tab === key ? 'active' : ''}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="legal-body" tabIndex={0}>
          {visibleSections.map((section) => (
            <section key={section.id} className="legal-section">
              <h3 className="legal-heading">{section.title}</h3>
              <p className="legal-subheading">{section.subtitle}</p>
              {section.paragraphs.map((paragraph, idx) => (
                <p key={idx} className="legal-paragraph">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>

        <div className="sheet-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

import { type ReactNode } from 'react'
import { useStore } from '../../hooks/useStore'
import { Upload, Tag, Cpu, Eye, FileJson, RotateCcw } from 'lucide-react'

type Step = 'upload' | 'tagging' | 'processing' | 'validate' | 'template'
interface Props { children: ReactNode; currentStep: Step }

const STEPS = [
  { id: 'upload'     as Step, label: 'Upload',     icon: Upload   },
  { id: 'tagging'    as Step, label: 'Tag',        icon: Tag      },
  { id: 'processing' as Step, label: 'Processing', icon: Cpu      },
  { id: 'validate'   as Step, label: 'Validate',   icon: Eye      },
  { id: 'template'   as Step, label: 'Template',   icon: FileJson },
]

export function Layout({ children, currentStep }: Props) {
  const { reset, pdfFileName, status } = useStore()
  const stepIndex = STEPS.findIndex(s => s.id === currentStep)

  return (
    <div style={{ display: 'flex', height: '100%' }}>
      {/* Sidebar */}
      <aside style={{
        width: 200, flexShrink: 0,
        background: '#fff',
        borderRight: '1px solid #e5e7eb',
        display: 'flex', flexDirection: 'column',
      }}>
        {/* Logo */}
        <div style={{ padding: '16px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', alignItems: 'center', gap: 9 }}>
          <div style={{
            width: 28, height: 28, borderRadius: 8,
            background: '#2563eb', display: 'flex', alignItems: 'center',
            justifyContent: 'center', flexShrink: 0,
          }}>
            <span style={{ color: 'white', fontWeight: 700, fontSize: 13 }}>P</span>
          </div>
          <span style={{ fontWeight: 700, fontSize: 14, color: '#111827', letterSpacing: '-0.01em' }}>
            PatternGen
          </span>
        </div>

        {/* Steps */}
        <nav style={{ flex: 1, padding: '8px 8px' }}>
          {STEPS.map((step, i) => {
            const Icon    = step.icon
            const isPast  = i < stepIndex
            const isCurr  = i === stepIndex
            const isFuture= i > stepIndex

            return (
              <div key={step.id} style={{
                display: 'flex', alignItems: 'center', gap: 9,
                padding: '8px 10px', borderRadius: 8, marginBottom: 2,
                background: isCurr ? '#eff6ff' : 'transparent',
                color: isCurr ? '#2563eb' : isPast ? '#6b7280' : '#d1d5db',
                cursor: isPast ? 'pointer' : 'default',
              }}>
                <div style={{
                  width: 20, height: 20, borderRadius: '50%',
                  flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: isCurr ? '#2563eb' : isPast ? '#e5e7eb' : 'transparent',
                  border: isFuture ? '1px solid #e5e7eb' : 'none',
                  color: isCurr ? 'white' : isPast ? '#6b7280' : '#d1d5db',
                }}>
                  {isPast
                    ? <svg width="9" height="9" viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round"/></svg>
                    : <Icon size={10} />
                  }
                </div>
                <span style={{ fontSize: 13, fontWeight: isCurr ? 600 : 400 }}>{step.label}</span>
                {isCurr && status === 'running' && (
                  <div style={{ width: 6, height: 6, borderRadius: '50%', background: '#2563eb', marginLeft: 'auto', animation: 'pulse 2s ease-in-out infinite' }} />
                )}
              </div>
            )
          })}
          <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}}`}</style>
        </nav>

        {/* Footer */}
        <div style={{ padding: '10px 10px', borderTop: '1px solid #e5e7eb' }}>
          {pdfFileName && (
            <div style={{ padding: '6px 10px', borderRadius: 7, background: '#f9fafb', marginBottom: 6 }}>
              <p style={{ fontSize: 10, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Document</p>
              <p style={{ fontSize: 11, color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pdfFileName}</p>
            </div>
          )}
          <button onClick={reset} style={{
            width: '100%', padding: '7px', borderRadius: 7,
            background: 'transparent', border: '1px solid #e5e7eb',
            color: '#6b7280', fontSize: 12, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
          }}>
            <RotateCcw size={12} /> New session
          </button>
        </div>
      </aside>

      {/* Main */}
      <main style={{ flex: 1, overflowY: 'auto', background: '#f3f4f6' }}>
        {children}
      </main>
    </div>
  )
}

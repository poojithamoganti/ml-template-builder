import { useState } from 'react'
import { Toaster } from 'react-hot-toast'
import { useStore } from './hooks/useStore'
import { UploadPage }     from './components/upload/UploadPage'
import { TaggingPage }    from './components/tagging/TaggingPage'
import { ProcessingPage } from './components/entities/ProcessingPage'
import { ValidatePage }   from './components/validate/ValidatePage'
import { TemplatePage }   from './components/template/TemplatePage'

type Step = 'upload' | 'tagging' | 'processing' | 'validate' | 'template'

export default function App() {
  const [step, setStep] = useState<Step>('upload')
  const { sessionId } = useStore()

  // Reset back to upload if session was cleared
  if (sessionId === null && step !== 'upload') setStep('upload')

  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            background: '#fff', color: '#111827',
            border: '1px solid #e5e7eb', fontSize: 13,
          },
        }}
      />
      {step === 'upload'     && <UploadPage     onNext={() => setStep('tagging')} />}
      {step === 'tagging'    && <TaggingPage    onBack={() => setStep('upload')}
                                                 onProceed={() => setStep('processing')} />}
      {step === 'processing' && <ProcessingPage onReviewNeeded={() => setStep('validate')}
                                                 onDone={() => setStep('template')} />}
      {step === 'validate'   && <ValidatePage   onApproved={() => setStep('template')} />}
      {step === 'template'   && <TemplatePage />}
    </>
  )
}

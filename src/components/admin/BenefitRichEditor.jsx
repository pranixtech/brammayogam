import { useEffect, useRef } from 'react'
import ReactQuill from 'react-quill-new'
import 'react-quill-new/dist/quill.snow.css'

const formats = ['bold', 'italic', 'underline', 'strike', 'list']
const modules = {
  toolbar: [['bold', 'italic', 'underline', 'strike'], [{ list: 'ordered' }, { list: 'bullet' }], ['clean']],
  history: { userOnly: true },
}

export default function BenefitRichEditor({ lang, number, value, disabled, onChange }) {
  const ref = useRef(null)
  const label = lang === 'ta' ? 'தமிழ்' : 'English'
  useEffect(() => {
    const root = ref.current.getEditor().root
    root.setAttribute('role', 'textbox')
    root.setAttribute('aria-multiline', 'true')
    root.setAttribute('aria-required', 'true')
    root.setAttribute('aria-label', `Benefit ${number} · ${label}`)
  }, [label, number])

  // Treat older plain text as literal text, even if it contains HTML tags.
  const document = typeof value === 'string' ? { ops: [{ insert: value + '\n' }] } : value
  return (
    <div className="admin-activities__field" lang={lang}>
      <span>{label}</span>
      <ReactQuill ref={ref} theme="snow" modules={modules} formats={formats}
        value={document} readOnly={disabled}
        onChange={(_html, _change, source, editor) => {
          if (source === 'user') onChange(editor.getContents())
        }}
      />
    </div>
  )
}

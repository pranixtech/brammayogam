import Delta from 'quill-delta'

function BenefitText({ insert, attributes = {} }) {
  let text = insert
  if (attributes.bold) text = <strong>{text}</strong>
  if (attributes.italic) text = <em>{text}</em>
  if (attributes.underline) text = <u>{text}</u>
  if (attributes.strike) text = <s>{text}</s>
  return text
}

// Render only supported formatting, without loading Quill on the registration page.
export function ClassBenefit({ value }) {
  if (typeof value === 'string') return value
  const blocks = []
  new Delta(value.ops).eachLine((line, { list }, index) => {
    const content = line.ops.length
      ? line.ops.map((op, i) => <BenefitText key={i} {...op} />)
      : <br />
    if (list) {
      if (blocks.at(-1)?.list !== list) blocks.push({ list, items: [] })
      blocks.at(-1).items.push(<li key={index}>{content}</li>)
    } else {
      blocks.push({ content })
    }
  })
  return blocks.map(({ list, items, content }, index) => {
    if (list === 'ordered') return <ol key={index}>{items}</ol>
    if (list === 'bullet') return <ul key={index}>{items}</ul>
    return <div key={index}>{content}</div>
  })
}

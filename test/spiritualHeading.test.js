import test from 'node:test'
import assert from 'node:assert/strict'
import { spiritualHeading } from '../src/utils/spiritualHeading.js'

test('existing Sri Aadhi Ammai slides have the correct bilingual heading independent of position', () => {
  for (const id of [1, 2, 3]) {
    const heading = spiritualHeading({ id, translations: { en: { description: 'Sri Aadhi Ammai – The Primordial Divine Mother' } } })
    assert.equal(heading.en, 'Sri Aadhi Ammai')
    assert.equal(heading.ta, 'ஸ்ரீ ஆதி அம்மை')
    assert.equal(heading.kicker.en, 'The Primordial Divine Mother')
    assert.equal(spiritualHeading({ id, description: 'ஸ்ரீ ஆதி அம்மை' }).en, heading.en)
  }
})

test('custom headings take precedence and unrelated slides never inherit the Guru caption', () => {
  assert.equal(spiritualHeading({ id: 1 }).en, 'Aadhi Nathar')
  assert.equal(spiritualHeading({ id: 3 }), undefined)
  const heading = spiritualHeading({ id: 1, translations: { en: { title: 'Light' }, ta: { title: 'ஒளி' } } })
  assert.equal(heading.en, 'Light')
  assert.equal(heading.ta, 'ஒளி')
  assert.equal(heading.kicker, undefined)
})

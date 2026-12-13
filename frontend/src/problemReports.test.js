import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportProblem } from './problemReports.js'

test('a report needs a category, and details only for Other', () => {
  assert.equal(reportProblem('', 'It leaks'), 'Choose what’s wrong.')
  assert.equal(reportProblem('toString', ''), 'Choose what’s wrong.')
  assert.equal(reportProblem('leaking', ''), '')
  assert.equal(reportProblem('other', ' \n'), 'Describe the problem.')
  assert.equal(reportProblem('other', 'Coin stuck'), '')
})

test('details are limited by characters, so an emoji counts once', () => {
  assert.equal(reportProblem('leaking', '💧'.repeat(500)), '')
  assert.equal(reportProblem('leaking', 'a'.repeat(501)), 'Use 500 characters or fewer.')
})

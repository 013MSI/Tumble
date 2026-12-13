// Same keys as CATEGORIES in backend/problems.py.
export const problemCategories = {
  wont_start: 'Won’t start',
  stopped: 'Stopped mid-cycle',
  leaking: 'Leaking',
  poor_results: 'Not cleaning or drying',
  noise_smell: 'Strange noise or smell',
  broken_part: 'Door or part broken',
  other: 'Other',
}

export const DESCRIPTION_LIMIT = 500

// What to fix before a report can be sent, or '' when it is ready.
export function reportProblem(category, description) {
  // Count Unicode characters as the server does, including emoji.
  if (Array.from(description.trim()).length > DESCRIPTION_LIMIT) return `Use ${DESCRIPTION_LIMIT} characters or fewer.`
  if (!Object.hasOwn(problemCategories, category)) return 'Choose what’s wrong.'
  if (category === 'other' && !description.trim()) return 'Describe the problem.'
  return ''
}

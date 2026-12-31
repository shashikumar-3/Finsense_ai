import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import PublicHomePage from './PublicHomePage'

describe('Public website separation', () => {
  for (const authenticated of [false, true]) it(`shows only marketing content with authenticated=${authenticated}`, () => {
    render(<MemoryRouter><PublicHomePage isAuthenticated={authenticated} /></MemoryRouter>)
    const navigation = within(screen.getByRole('navigation', { name: 'Main navigation' }))
    expect(navigation.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(navigation.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', authenticated ? '/app' : '/signup')
    expect(screen.queryByText('Research dashboard')).not.toBeInTheDocument()
    expect(screen.queryByText('Signal snapshot')).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    for (const section of ['features', 'how-it-works', 'about']) expect(document.getElementById(section)).not.toBeNull()
  })
})

import { Link } from 'react-router-dom'

export default function PolicyPage({ type }) {
  const privacy = type === 'privacy'
  return <div className="public-site">
    <header className="site-nav"><div className="site-nav-inner"><Link className="site-brand" to="/">FinSense AI</Link><Link to="/login">Sign in</Link></div></header>
    <main className="mx-auto max-w-3xl px-6 py-16 space-y-8">
      <h1 className="text-4xl font-medium tracking-tight">{privacy ? 'Privacy notice' : 'Terms of use'}</h1>
      <p className="text-sm text-slate-600">Product disclosures · Updated 29 December 2026</p>
      {privacy ? <>
        <section className="space-y-3"><h2 className="text-xl font-medium">Account and financial records</h2><p>FinSense AI uses Supabase for sign-in and account storage. Your profile, saved portfolio transactions and financial planning inputs are associated with your account. Google sign-in is handled through the configured authentication provider.</p></section>
        <section className="space-y-3"><h2 className="text-xl font-medium">Research requests</h2><p>AI questions and relevant research context are sent to the configured AI provider, Gemini. Portfolio and planning explanation features may include the financial information needed for that explanation. Avoid entering passwords, account credentials or information unrelated to your research.</p></section>
        <section className="space-y-3"><h2 className="text-xl font-medium">Browser storage</h2><p>The application stores authentication sessions and appearance preferences in browser storage. Stock chat history is kept in session storage for the current browser tab and is cleared on sign-out. Clearing browser storage does not delete financial records saved to your account.</p></section>
        <section className="space-y-3"><h2 className="text-xl font-medium">Your controls</h2><p>You can edit your display name and username, manage supported security settings, sign out, and edit or delete supported portfolio and planning records inside the workspace.</p></section>
      </> : <>
        <section className="space-y-3"><h2 className="text-xl font-medium">Research and planning</h2><p>FinSense AI provides financial research and planning tools. Its outputs are informational and do not constitute personalized investment advice, an offer to trade, or a promise of investment performance.</p></section>
        <section className="space-y-3"><h2 className="text-xl font-medium">Data and AI limitations</h2><p>Market data can be delayed, incomplete or unavailable. AI explanations can contain errors. Check dates, sources and calculations before relying on an output. Scenarios and planning projections depend on assumptions and are not predictions or guaranteed outcomes.</p></section>
        <section className="space-y-3"><h2 className="text-xl font-medium">Responsible use</h2><p>Keep your account credentials secure. Use only financial records you are authorized to manage. Do not attempt to access another person's data or disrupt the service.</p></section>
      </>}
      <p className="border-t border-slate-300 pt-6 text-sm text-slate-600">These product disclosures require operator review before public launch. Operator identity, privacy contact, retention periods and applicable legal terms have not been supplied.</p>
      <Link className="site-text-link" to="/">Return to FinSense AI</Link>
    </main>
  </div>
}

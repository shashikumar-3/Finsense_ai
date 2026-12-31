import { ArrowDownRight, ArrowRight, BookOpen, BriefcaseBusiness, ChartNoAxesCombined, ChevronRight, Compass, Landmark, Menu, MessageSquareText, MoveUpRight, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BrandMark } from '../components/AppShell'

const features = [
  { number: '01', icon: ChartNoAxesCombined, title: 'Research a company, in context', copy: 'Bring fundamentals, technical signals and historical performance into one place, with scenario analysis to test your assumptions.', link: 'Explore stocks', to: '/stocks' },
  { number: '02', icon: Compass, title: 'Read the market around it', copy: 'Follow financial news, sentiment and market developments alongside the signals that may shape a stock or sector.', link: 'View intelligence', to: '/insights' },
  { number: '03', icon: MessageSquareText, title: 'Ask better questions', copy: 'Use contextual conversations to make complex financial research easier to examine and understand.', link: 'Open the workspace', to: '/app' },
  { number: '04', icon: BriefcaseBusiness, title: 'See your portfolio clearly', copy: 'Track holdings, transactions, performance and profit or loss in a portfolio ledger built around your activity.', link: 'Explore portfolio', to: '/portfolio' },
  { number: '05', icon: Landmark, title: 'Plan beyond the market', copy: 'Bring assets, liabilities, cashflows and goals together, then explore plans with explicit assumptions.', link: 'Explore planning', to: '/planner' },
  { number: '06', icon: ArrowDownRight, title: 'Trace an economic ripple', copy: 'Explore how changes in rates, inflation, oil, currency and growth may flow through configured sectors and stocks.', link: 'Explore scenarios', to: '/insights' },
]

function Preview() {
  return <div className="research-map" aria-label="How FinSense connects financial research">
    <div className="research-map-label">The FinSense perspective</div>
    <div className="research-map-center"><BrandMark /><h2>One question.<br />A wider perspective.</h2><p>Connect the company, the economy and your financial goals.</p></div>
    <div className="research-map-row"><BookOpen size={20} /><div><strong>Understand the business</strong><span>Fundamentals and historical evidence</span></div><span>01</span></div>
    <div className="research-map-row"><Compass size={20} /><div><strong>Explore the forces around it</strong><span>News, technical signals and macro scenarios</span></div><span>02</span></div>
    <div className="research-map-row"><Landmark size={20} /><div><strong>Put your plans in perspective</strong><span>Portfolio records and financial goals</span></div><span>03</span></div>
  </div>
}

function PublicHomePage({ isAuthenticated }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const startPath = isAuthenticated ? '/app' : '/signup'
  const closeMenu = () => setMenuOpen(false)
  return (
    <div className="public-site">
      <header className="site-nav"><div className="site-nav-inner"><Link to="/" className="site-brand" aria-label="FinSense AI home"><BrandMark /><span>FinSense <span className="text-muted">AI</span></span></Link>
        <nav className={`site-links ${menuOpen ? 'is-open' : ''}`} aria-label="Main navigation"><a href="#home" onClick={closeMenu}>Home</a><a href="#features" onClick={closeMenu}>Features</a><a href="#how-it-works" onClick={closeMenu}>How it works</a><a href="#about" onClick={closeMenu}>About</a><Link to="/login" onClick={closeMenu}>Sign in</Link><Link className="site-nav-cta" to={startPath} onClick={closeMenu}>Get started <ArrowRight size={15} /></Link></nav>
        <button className="site-menu-toggle" aria-expanded={menuOpen} aria-label={menuOpen ? 'Close menu' : 'Open menu'} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X /> : <Menu />}</button>
      </div></header>
      <main>
        <section className="site-hero" id="home"><div className="site-hero-inner"><div className="site-hero-copy"><div className="site-kicker"><span className="status-dot bg-positive" /> A financial research workspace for India</div><h1>Understand the market.<br /><span>See the bigger picture.</span></h1><p className="site-hero-lede">Stock research, market intelligence and personal financial planning, brought together to help you think through your next decision.</p><div className="site-hero-actions"><Link className="site-button-primary" to={startPath}>{isAuthenticated ? 'Open your workspace' : 'Get started'} <ArrowRight size={16} /></Link><a className="site-button-secondary" href="#features">Explore the platform <ChevronRight size={16} /></a></div><p className="site-hero-note"><ShieldCheck size={14} /> Research tools for informed decisions. No promise of returns.</p></div><div className="site-hero-visual"><div className="site-index-note"><span className="font-mono text-[10px] text-muted">THE RESEARCH DESK</span><span className="flex items-center gap-2 text-[11px] text-secondary"><i className="status-dot bg-positive" /> Built around NSE equities</span></div><Preview /><div className="site-orbit-caption"><span>Research</span><span className="site-orbit-line" /><span>Context</span><span className="site-orbit-line" /><span>Decisions</span></div></div></div><div className="site-hero-bottom"><span>One workspace, connected perspectives</span><span className="font-mono">EQUITY / MACRO / WEALTH</span></div></section>

        <section className="site-intro" id="about"><span className="site-section-kicker">A wider lens on your finances</span><div className="site-intro-grid"><h2>Markets don’t happen<br />in isolation.</h2><div><p>Company fundamentals meet economic change. Investment decisions meet personal goals. FinSense AI gives you a place to explore those connections with more context.</p><a className="site-text-link" href="#features">See what you can explore <MoveUpRight size={15} /></a></div></div></section>
        <section className="site-features" id="features"><div className="site-section-heading"><div><span className="site-section-kicker">Inside FinSense AI</span><h2>Tools for the whole<br />financial picture.</h2></div><p>Move from a company’s fundamentals to the forces around it, then back to the plans you’re building.</p></div><div className="site-feature-grid">{features.map(({ number, icon: Icon, title, copy, link, to }) => <article className="site-feature" key={number}><div className="site-feature-top"><span className="font-mono text-[11px] text-muted">{number}</span><Icon size={18} strokeWidth={1.5} /></div><h3>{title}</h3><p>{copy}</p><Link to={to}>{link} <ArrowRight size={14} /></Link></article>)}</div></section>
        <section className="site-method" id="how-it-works"><div className="site-method-heading"><span className="site-section-kicker">A considered workflow</span><h2>From question<br />to clearer thinking.</h2><p>Start with what matters to you. Follow the evidence available. Keep assumptions visible.</p></div><div className="site-steps"><article><span>01</span><h3>Create your account</h3><p>Set up your personal workspace to access research and planning tools.</p></article><article><span>02</span><h3>Explore the context</h3><p>Look across stocks, market intelligence, portfolio activity and economic scenarios.</p></article><article><span>03</span><h3>Make your own call</h3><p>Use explanations and data as inputs to your decisions, with limitations in view.</p></article></div></section>
        <section className="site-trust"><div className="site-trust-mark"><ShieldCheck size={22} strokeWidth={1.4} /></div><div><span className="site-section-kicker">Clarity includes limits</span><h2>Analysis is a starting point.<br />Your judgment stays central.</h2><p>Data availability can vary. AI generated explanations can be incomplete or wrong. FinSense AI is a research and planning workspace, not investment advice or a guarantee of outcomes.</p></div><Link to="/insights">Explore the workspace <ArrowRight size={15} /></Link></section>
        <section className="site-final-cta"><div className="site-final-ornament" aria-hidden="true"><span /><span /><span /><span /><span /></div><span className="site-section-kicker">Make room for a wider view</span><h2>Your financial research<br />starts here.</h2><p>Bring market research, portfolio insights and financial planning together with FinSense AI.</p><Link className="site-button-primary" to={startPath}>{isAuthenticated ? 'Go to your workspace' : 'Get started'} <ArrowRight size={16} /></Link></section>
      </main>
      <footer className="site-footer"><div className="site-footer-main"><div className="site-footer-brand"><Link to="/" className="site-brand"><BrandMark /><span>FinSense <span className="text-muted">AI</span></span></Link><p>A financial research and planning workspace for Indian markets.</p></div><div className="site-footer-col"><span>Platform</span><Link to="/stocks">Stock research</Link><Link to="/insights">Market intelligence</Link><Link to="/portfolio">Portfolio</Link><Link to="/planner">Financial planner</Link></div><div className="site-footer-col"><span>FinSense AI</span><a href="#features">Features</a><a href="#how-it-works">How it works</a><a href="#about">About</a><Link to="/login">Sign in</Link></div><div className="site-footer-col"><span>Policies</span><Link to="/privacy">Privacy policy</Link><Link to="/terms">Terms of service</Link><a href="#risk">Risk disclaimer</a></div></div><div className="site-footer-bottom" id="risk"><span>© {new Date().getFullYear()} FinSense AI</span><span>For research and informational purposes. Not investment advice.</span></div></footer>
    </div>
  )
}

export default PublicHomePage

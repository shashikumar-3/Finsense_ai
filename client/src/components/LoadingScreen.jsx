export default function LoadingScreen({ message = 'Loading FinSense AI' }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 text-primary">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-hairline border-t-accent" />
        <div className="space-y-1">
          <p className="text-[14px] font-medium text-primary">{message}</p>
          <p className="text-[12px] text-muted">Preparing market workspace</p>
        </div>
      </div>
    </div>
  )
}

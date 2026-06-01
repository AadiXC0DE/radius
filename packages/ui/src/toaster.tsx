import { Toaster as SonnerToaster, type ToasterProps } from 'sonner'

export const sharedToastClassNames = {
  toast:
    'pointer-events-auto relative w-full max-w-[420px] rounded-2xl border border-black/10 bg-white/95 px-5 py-4 text-sm text-neutral-900 shadow-[0_28px_65px_rgba(15,15,23,0.18)] backdrop-blur-[22px] dark:border-white/10 dark:bg-[#111216]/90 dark:text-white dark:shadow-[0_45px_85px_rgba(0,0,0,0.65)] data-[type=success]:border-[#30d158]/40 data-[type=success]:shadow-[0_25px_55px_rgba(48,209,88,0.35)] data-[type=error]:border-[#ff453a]/40 data-[type=error]:shadow-[0_25px_55px_rgba(255,69,58,0.35)] data-[type=warning]:border-[#ffd60a]/40 data-[type=warning]:shadow-[0_25px_55px_rgba(255,214,10,0.35)]',
  content: 'flex w-full flex-col gap-1 text-left',
  title: 'text-[15px] font-semibold leading-tight tracking-tight',
  description: 'text-sm leading-relaxed text-neutral-500 dark:text-white/70',
  actionButton:
    'rounded-full bg-[#0A84FF] px-4 py-1.5 text-[13px] font-semibold text-white shadow-[0_15px_35px_rgba(10,132,255,0.35)] transition hover:bg-[#1B8CFF] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#0A84FF]/30',
  cancelButton:
    'rounded-full px-4 py-1.5 text-[13px] font-medium text-neutral-600 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/10 dark:text-white/70 dark:hover:bg-white/10 dark:focus-visible:ring-white/20',
  closeButton:
    'rounded-full border border-transparent bg-black/5 p-2 text-neutral-500 transition hover:bg-black/10 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/10 dark:bg-white/10 dark:text-white/70 dark:hover:bg-white/15 dark:hover:text-white dark:focus-visible:ring-white/30',
} as const

export function SharedToaster(props: ToasterProps) {
  return (
    <SonnerToaster
      position="bottom-left"
      closeButton={false}
      duration={4500}
      toastOptions={{
        classNames: sharedToastClassNames,
      }}
      {...props}
    />
  )
}

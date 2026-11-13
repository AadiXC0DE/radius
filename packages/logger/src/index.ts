import { createConsola, type ConsolaInstance } from 'consola'

export type { ConsolaInstance }

type DiagnosticReporter = (level: 'warn' | 'error', tag: string, args: unknown[]) => void
let diagnosticReporter: DiagnosticReporter | undefined

/** Runs independently of console verbosity, including Vercel's silent production console. */
export function setDiagnosticReporter(reporter: DiagnosticReporter): void {
  diagnosticReporter = reporter
}

/** Extended logger with decorative log support (never muted, even in prod) */
export type LoggerWithDecorative = ConsolaInstance & {
  decorative: (message: string) => void
}

function getLogLevel(): number {
  if (process.env.CONSOLA_LEVEL !== undefined) {
    return parseInt(process.env.CONSOLA_LEVEL, 10)
  }
  // Mute all logs when website runs in Vercel production (app doesn't have VERCEL_ENV)
  if (process.env.VERCEL_ENV === 'production') {
    return -999 // silent - disables all logs
  }
  return 3 // default: info and above
}

export const logger = createConsola({
  level: getLogLevel(),
  defaults: { tag: 'inspector' },
})

/** Separate instance for decorative logs - always verbose, never muted in prod */
const decorativeLogger = createConsola({
  level: 5,
  defaults: { tag: 'inspector' },
})

export function createLogger(tag: string): LoggerWithDecorative {
  const log = logger.withTag(tag)
  const decorative = decorativeLogger.withTag(tag)
  const warn = log.warn.bind(log)
  const error = log.error.bind(log)
  const report = (level: 'warn' | 'error', args: unknown[]) => {
    try { diagnosticReporter?.(level, tag, args) } catch { /* Logging never changes the result. */ }
  }
  return Object.assign(log, {
    warn: (...args: unknown[]) => { report('warn', args); warn(args[0], ...args.slice(1)) },
    error: (...args: unknown[]) => { report('error', args); error(args[0], ...args.slice(1)) },
    decorative: (message: string) => decorative.log(message),
  })
}

/** Radius logo ASCII art - use with log.decorative() or logInspectorBanner() */
export const INSPECTOR_BANNER = `                          .+=*+*+++++++++++++==-                                           
                     +=++#%@@@%%%@@@@@@@@@@@@@@%*++-                                       
                  *+*%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@#*==                                   
               =*#%%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%*+=                                
            -+*#%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%#**                              
           #%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%@%*                            
         *%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%#*=                          
       +*#@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@#*                         
      =%%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@#*                       
     +%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%#+                      
    +#@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%-                     
   =%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@#*                    
  =%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%%*                   
 +%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%%%                   
 %@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@#                  
+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%                  
-@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@+                 
+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@+                 
*@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@   @@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@+                 
+%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@           @@@@@@@@@@@@@@@@@@@@@@@@@@@@+                 
+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  .:::::::      @@@@@@@@@@@@@@@@@@@@@@@@+                 
+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@ .:::::::::::::      @@@@@@@@@@@@@@@@@@@+                 
+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::::::      @@@@@@@@@@@@@@*                 
+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::::      .@@@@@@@@@                  
*@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::::::::      @@@@@                  
 #@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@ .:::::::::::::::::::::::::::::      @@@@@             
 *%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::::::::::::::::      .@@           
  =%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::::::::::::::::::::   %@          
   =%%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::::::::::::::::::::::::::  @+         
    #@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::::::::::::::::::::::::::  @*         
     ##@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::::::::::::::::::::::::   @=         
      +#%%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::::::::::::::     @@@          
       =##%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::::::::::::::::     @@@@            
         +#%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::::::     @@@@                
           +#%@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::::.    @@@@                   
             #%@@@@@@@@@@@@@@@@@@@@@@@@@@@@  :::::::::::::::::   @@@                       
               *#%@@@@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::::  @@@                         
                  *+#%@@@@@@@@@@@@@@@@@@@@@@  ::::::::::::::  @@                           
                      =+*#%@%@@@@@@@@@@@@@@@@  ::::::::::::  @@                            
                          -+*++++#%@%@@%#++#@@ .::::::::::  @@#                            
                                            %@  :::::::::  @@*                             
                                             @@  :::::::  %@                               
                                              @%   :::   .@                                
                                               @@       @@                                 
                                                 @@@@@@@                                   
                                                                                           
                                                                                           
                                                                                           
                                                                                           
                                                                                           `

/** Logs the Radius banner. Never muted, even in production. */
export function logInspectorBanner(log?: LoggerWithDecorative): void {
  const l = log ?? createLogger('inspector')
  l.decorative(INSPECTOR_BANNER)
}

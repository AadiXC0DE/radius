import { useEffect, useRef, useState, type RefObject } from 'react'

interface UseInViewportOptions {
  rootMargin?: string
  threshold?: number
  once?: boolean
  delay?: number
}

export function useInViewport<T extends HTMLElement = HTMLDivElement>(
  options: UseInViewportOptions = {}
): [RefObject<T | null>, boolean] {
  const {
    rootMargin = '100px',
    threshold = 0,
    once = true,
    delay = 0,
  } = options

  const ref = useRef<T>(null)
  const [isInViewport, setIsInViewport] = useState(false)
  const hasBeenVisible = useRef(false)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (once && hasBeenVisible.current) return

    if (typeof IntersectionObserver === 'undefined') {
      setIsInViewport(true)
      hasBeenVisible.current = true
      return
    }

    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry.isIntersecting) {
          if (delay > 0) {
            timeoutId = setTimeout(() => {
              setIsInViewport(true)
              hasBeenVisible.current = true
              if (once) observer.disconnect()
            }, delay)
          } else {
            setIsInViewport(true)
            hasBeenVisible.current = true
            if (once) observer.disconnect()
          }
        } else if (!once) {
          if (timeoutId) {
            clearTimeout(timeoutId)
            timeoutId = null
          }
          setIsInViewport(false)
        }
      },
      { rootMargin, threshold }
    )

    observer.observe(element)

    return () => {
      if (timeoutId) clearTimeout(timeoutId)
      observer.disconnect()
    }
  }, [rootMargin, threshold, once, delay])

  return [ref, isInViewport]
}

export function useElementInViewport(
  elementRef: RefObject<HTMLElement>,
  options: UseInViewportOptions = {}
): boolean {
  const {
    rootMargin = '100px',
    threshold = 0,
    once = true,
    delay = 0,
  } = options

  const [isInViewport, setIsInViewport] = useState(false)
  const hasBeenVisible = useRef(false)

  useEffect(() => {
    const element = elementRef.current
    if (!element) return
    if (once && hasBeenVisible.current) return

    if (typeof IntersectionObserver === 'undefined') {
      setIsInViewport(true)
      hasBeenVisible.current = true
      return
    }

    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry.isIntersecting) {
          if (delay > 0) {
            timeoutId = setTimeout(() => {
              setIsInViewport(true)
              hasBeenVisible.current = true
              if (once) observer.disconnect()
            }, delay)
          } else {
            setIsInViewport(true)
            hasBeenVisible.current = true
            if (once) observer.disconnect()
          }
        } else if (!once) {
          if (timeoutId) {
            clearTimeout(timeoutId)
            timeoutId = null
          }
          setIsInViewport(false)
        }
      },
      { rootMargin, threshold }
    )

    observer.observe(element)

    return () => {
      if (timeoutId) clearTimeout(timeoutId)
      observer.disconnect()
    }
  }, [elementRef, rootMargin, threshold, once, delay])

  return isInViewport
}

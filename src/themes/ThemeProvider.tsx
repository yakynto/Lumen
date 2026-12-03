import { createContext, useContext, type ReactNode } from 'react'
import { usePreferences } from '../store/preferences'
import { ThemeRegistry } from './ThemeRegistry'

const ThemeContext = createContext(ThemeRegistry.get(null))

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = usePreferences(state => state.theme)
  return <ThemeContext.Provider value={ThemeRegistry.get(theme)}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)

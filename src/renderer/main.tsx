import { createRoot } from 'react-dom/client'
import { LaunchScreen } from '../components/LaunchScreen'
import './style.css'
import './motion.css'
import { loadPreferences } from '../store/preferences'
import { ThemeProvider } from '../themes/ThemeProvider'

void loadPreferences().then(() => createRoot(document.getElementById('root')!).render(
  <ThemeProvider><LaunchScreen /></ThemeProvider>,
))

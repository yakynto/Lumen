import { createRoot } from 'react-dom/client'
import { LaunchScreen } from '../components/LaunchScreen'
import './style.css'
import './home.css'
import './motion.css'
import './currentTrack.css'
import './fullscreenLayout.css'
import { loadPreferences } from '../store/preferences'
import { ThemeProvider } from '../themes/ThemeProvider'
import { connectOverlayPlayback } from '../store/overlayPlayback'

void loadPreferences().then(() => {
  connectOverlayPlayback()
  createRoot(document.getElementById('root')!).render(<ThemeProvider><LaunchScreen /></ThemeProvider>)
})

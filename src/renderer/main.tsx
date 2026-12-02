import { createRoot } from 'react-dom/client'
import { LaunchScreen } from '../components/LaunchScreen'
import './style.css'
import { loadPreferences } from '../store/preferences'

void loadPreferences().then(() => createRoot(document.getElementById('root')!).render(<LaunchScreen />))

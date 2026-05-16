import { HashRouter, Routes, Route } from 'react-router-dom'
import AppLayout from './components/layout/AppLayout'
import Dashboard from './pages/Dashboard'
import Sniper from './pages/Sniper'
import Arbitrage from './pages/Arbitrage'
import MEV from './pages/MEV'
import Charts from './pages/Charts'
import Settings from './pages/Settings'

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/sniper" element={<Sniper />} />
          <Route path="/arbitrage" element={<Arbitrage />} />
          <Route path="/mev" element={<MEV />} />
          <Route path="/charts" element={<Charts />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}

import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { LiquidGlassFilters } from "./components/AmbientBackdrop";
import Home from "./pages/Home";
import Library from "./pages/Library";
import Remote from "./pages/Remote";
import Settings from "./pages/Settings";
import TvPlayer from "./pages/TvPlayer";

export function App() {
  return (
    <BrowserRouter>
      <LiquidGlassFilters />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/tv" element={<TvPlayer />} />
        <Route path="/remote" element={<Remote />} />
        <Route path="/library" element={<Library />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;

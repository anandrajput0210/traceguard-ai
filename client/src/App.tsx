import { BrowserRouter, Route, Routes } from 'react-router-dom';
import BenchmarkPage from './pages/BenchmarkPage';
import IncidentPage from './pages/IncidentPage';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<IncidentPage />} />
        <Route path="/benchmark" element={<BenchmarkPage />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App

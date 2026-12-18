import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './assets/tailwindcss.css';
import Layout from './components/Layout';
import Home from './views/Home';
import EnterTeam from './views/EnterTeam';
import Commissioner from './views/Commissioner';
import Player from './views/Player';
import UpdateTeam from './views/UpdateTeam';
import NotFound from './views/404';

function App() {

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}> 
          <Route path="/" element={<Home />} />
          <Route path="/commissioner" element={<Commissioner />} />
          <Route path="/enter-team" element={<EnterTeam />} />
          <Route path="/update-team" element={<UpdateTeam />} />
          <Route path="/players/:id" element={<Player />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

export default App;

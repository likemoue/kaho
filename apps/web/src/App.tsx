import { BrowserRouter, Route, Routes } from "react-router-dom";
import { I18nProvider } from "./i18n/I18nContext";
import { AdminPage } from "./pages/AdminPage";
import { AssignPage } from "./pages/AssignPage";
import { HostPage } from "./pages/HostPage";
import { JoinPage } from "./pages/JoinPage";
import { PlayPage } from "./pages/PlayPage";

export function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<JoinPage />} />
          <Route path="/play" element={<JoinPage />} />
          <Route path="/play/:pin" element={<PlayPage />} />
          <Route path="/assign/:code" element={<AssignPage />} />
          <Route path="/host/:pin" element={<HostPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/*" element={<AdminPage />} />
          <Route path="*" element={<JoinPage />} />
        </Routes>
      </BrowserRouter>
    </I18nProvider>
  );
}

export default App;

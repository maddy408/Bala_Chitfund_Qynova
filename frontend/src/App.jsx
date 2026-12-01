import { Routes, Route } from 'react-router-dom';
import AppLayout from './components/layout/AppLayout';
import ProtectedRoute from './components/layout/ProtectedRoute';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Members from './pages/Members';
import MemberLedger from './pages/MemberLedger';
import ChitGroups from './pages/ChitGroups';
import GroupDetail from './pages/GroupDetail';
import Collections from './pages/Collections';
import Receipt from './pages/Receipt';
import Auctions from './pages/Auctions';
import AuctionDetail from './pages/AuctionDetail';
import PrizePayments from './pages/PrizePayments';
import Settings from './pages/Settings';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/payments/:id/receipt"
        element={
          <ProtectedRoute>
            <Receipt />
          </ProtectedRoute>
        }
      />
      <Route
        path="/offline-receipts/:uuid"
        element={
          <ProtectedRoute>
            <Receipt />
          </ProtectedRoute>
        }
      />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="members" element={<Members />} />
        <Route path="members/:id/ledger" element={<MemberLedger />} />
        <Route path="groups" element={<ChitGroups />} />
        <Route path="groups/:id" element={<GroupDetail />} />
        <Route path="collections" element={<Collections />} />
        <Route path="auctions" element={<Auctions />} />
        <Route path="auctions/:id" element={<AuctionDetail />} />
        <Route path="prize-payments" element={<PrizePayments />} />
        <Route path="reports" element={<Settings />} />
        <Route path="reports/:tab" element={<Settings />} />
      </Route>
    </Routes>
  );
}

import { QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router-dom";

import { makeQueryClient } from "./api/queryClient";
import { Layout } from "./components/Layout";
import { Appliance } from "./pages/Appliance";
import { DesignSystem } from "./pages/DesignSystem";
import { Dhw } from "./pages/Dhw";
import { Energy } from "./pages/Energy";
import { Heating } from "./pages/Heating";
import { History } from "./pages/History";
import { Home } from "./pages/Home";
import { More } from "./pages/More";
import { NotFound } from "./pages/NotFound";
import { Overview } from "./pages/Overview";
import { Settings } from "./pages/Settings";
import { System } from "./pages/System";
import { Tablet } from "./pages/Tablet";
import { Weather } from "./pages/Weather";

export const routes = [
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Overview /> },
      { path: "tablette", element: <Tablet /> },
      { path: "ecs", element: <Dhw /> },
      { path: "chauffage", element: <Heating /> },
      { path: "appareils", element: <Home /> },
      { path: "appareils/:id", element: <Appliance /> },
      { path: "maison/*", element: <Navigate to="/" replace /> },
      { path: "historique", element: <History /> },
      { path: "energie", element: <Energy /> },
      { path: "meteo", element: <Weather /> },
      { path: "reglages", element: <Settings /> },
      { path: "systeme", element: <System /> },
      { path: "plus", element: <More /> },
      { path: "design", element: <DesignSystem /> },
      { path: "*", element: <NotFound /> },
    ],
  },
];

const router = createBrowserRouter(routes);
const queryClient = makeQueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

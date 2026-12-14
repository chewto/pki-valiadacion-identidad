import { Suspense, lazy } from "react";
import { HashRouter as Router, Route, Routes } from "react-router-dom";
import { ValidacionIdentidad } from "@layouts/validacion-identidad";
// import EKYCLleida from "@layouts/ekyc-lleida";
import BarcodeCapture from "@components/validacion-identidad/barcode-capture";
import TestBrowser from "@components/validacion-identidad/test-browser";
import Verify from "@pages/verify/verify";
import NetworkDashboard from "@layouts/speed-test";
import  TestCamera from "@components/test/test-camera";
import TestModelo from "@components/test/test-modelo";
import useCountry from "@nucleo/hooks/useCountry";

// Las herramientas de diagnostico cargan el motor local bajo demanda. Asi el
// flujo normal (que usa el modelo del servidor) no incluye ese codigo en su
// bundle inicial.
const TestDocumentoVision = lazy(
  () => import("@components/test/test-documento-vision")
);
const TestLectorDocumentos = lazy(
  () => import("@components/test/test-lector-documentos")
);

function App() {

  useCountry();

  return (
    <Suspense
      fallback={
        <div role="status" style={{ padding: 24, textAlign: "center" }}>
          Cargando herramienta...
        </div>
      }
    >
      <Router>
        <Routes>
        <Route
          path="/ekyc-efirma"
          element={<ValidacionIdentidad standalone={false} />}
        />
        <Route
          path="/verify/:payload"
          element={<Verify/>}
        />
        <Route path="/ekyc">
          <Route
            path="validation/:hash"
            element={<ValidacionIdentidad standalone={true} />}
          />
        </Route>
        <Route path="test">
          <Route path="barcode-test" element={<BarcodeCapture/>}/>
          <Route path="deteccion" element={<TestBrowser/>}/>
          <Route path="net" element={<NetworkDashboard/>}/>
          <Route path="camera" element={<TestCamera/>}/>
          <Route path="modelo" element={<TestModelo/>}/>
          <Route path="documento-vision" element={<TestDocumentoVision/>}/>
          <Route path="lector" element={<TestLectorDocumentos/>}/>
        </Route>
        </Routes>
      </Router>
    </Suspense>
  );
}

export default App;

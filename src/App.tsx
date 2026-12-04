import { HashRouter as Router, Route, Routes } from "react-router-dom";
import { ValidacionIdentidad } from "@layouts/validacion-identidad";
import { ErrorBoundary } from "@components/ui/error-boundary";
// import EKYCLleida from "@layouts/ekyc-lleida";
import BarcodeCapture from "@components/validacion-identidad/barcode-capture";
import TestBrowser from "@components/validacion-identidad/test-browser";
import Verify from "@pages/verify/verify";
import NetworkDashboard from "@layouts/speed-test";
import  TestCamera from "@components/test/test-camera";
import TestModelo from "@components/test/test-modelo";
import TestDocumentoVision from "@components/test/test-documento-vision";
import TestLectorDocumentos from "@components/test/test-lector-documentos";
import useCountry from "@nucleo/hooks/useCountry";

function App() {

  useCountry();

  return (
    <ErrorBoundary>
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
    </ErrorBoundary>

  );
}

export default App;

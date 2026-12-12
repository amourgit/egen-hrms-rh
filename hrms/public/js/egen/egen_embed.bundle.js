import { connectToEgen } from "@egen-civitas/esm-embed-client";

import { startEgenIntegration } from "./egen_integration.js";

// Inside the EGEN Core's iframe this links the desk (and the login page) to it; anywhere else it does nothing.
startEgenIntegration({ connect: connectToEgen });

# Kubernetes on macOS with a Node.js App

A step-by-step guide to running a small Express app on a local Kubernetes cluster using Docker Desktop, Minikube and kubectl.

## Contents

1. [Prerequisites](#1-prerequisites)
2. [Install the tools](#2-install-the-tools)
3. [Start the cluster](#3-start-the-cluster)
4. [Create the app](#4-create-the-app)
5. [Build the image](#5-build-the-image)
6. [Deploy](#6-deploy)
7. [Test load balancing](#7-test-load-balancing)
8. [Self-healing and scaling](#8-self-healing-and-scaling)
9. [Change configuration](#9-change-configuration)
10. [Release a new version and roll back](#10-release-a-new-version-and-roll-back)
11. [Troubleshooting](#11-troubleshooting)
12. [Clean up](#12-clean-up)

## Key concepts

| Object | Purpose |
|---|---|
| Pod | Smallest unit; runs one or more containers |
| Deployment | Keeps the requested number of Pods running and handles updates |
| Service | Stable address that spreads traffic across Pods |
| ConfigMap | Non-secret configuration |
| Secret | Passwords and keys |

## 1. Prerequisites

- macOS on Apple Silicon or Intel
- At least 2 CPUs, 2 GB of free memory and 20 GB of free disk space
- Node.js and npm

```bash
uname -m
sw_vers
node -v
```

## 2. Install the tools

Install Homebrew if `brew --version` fails, then run any commands it shows under "Next steps":

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Install Docker Desktop, kubectl and Minikube:

```bash
brew install --cask docker-desktop
brew install kubectl minikube
open -a Docker
```

Wait until Docker is running, then check:

```bash
docker run hello-world
kubectl version --client
minikube version
```

## 3. Start the cluster

```bash
minikube start --driver=docker
minikube status
kubectl get nodes
```

The node should show `Ready`.

## 4. Create the app

```bash
mkdir hello-node && cd hello-node
npm init -y
npm install express
```

Project layout:

```
hello-node/
├── server.js
├── package.json
├── package-lock.json
├── Dockerfile
├── .dockerignore
└── k8s.yaml
```

### server.js

```js
const express = require("express");
const os = require("os");

const app = express();
const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
  res.json({
    message: process.env.APP_MESSAGE || "Hello",
    pod: os.hostname(),
  });
});

app.get("/health", (req, res) => res.send("ok"));

const server = app.listen(PORT, () => console.log(`Running on ${PORT}`));

// Kubernetes sends SIGTERM before stopping a Pod
process.on("SIGTERM", () => server.close(() => process.exit(0)));
```

### Dockerfile

```dockerfile
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

### .dockerignore

```
node_modules
.env
.git
```

### k8s.yaml

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: hello-config
data:
  APP_MESSAGE: "Hello from Kubernetes"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: hello-node
spec:
  replicas: 3
  selector:
    matchLabels:
      app: hello-node
  template:
    metadata:
      labels:
        app: hello-node
    spec:
      containers:
        - name: app
          image: hello-node:1.0
          ports:
            - containerPort: 3000
          envFrom:
            - configMapRef:
                name: hello-config
            - secretRef:
                name: hello-secret
          readinessProbe:
            httpGet: { path: /health, port: 3000 }
          livenessProbe:
            httpGet: { path: /health, port: 3000 }
            initialDelaySeconds: 10
          resources:
            requests: { cpu: 100m, memory: 128Mi }
            limits: { cpu: 500m, memory: 256Mi }
---
apiVersion: v1
kind: Service
metadata:
  name: hello-node
spec:
  type: NodePort
  selector:
    app: hello-node
  ports:
    - port: 80
      targetPort: 3000
```

`configMapRef` must name a ConfigMap and `secretRef` must name a Secret. Use spaces, not tabs.

## 5. Build the image

This builds the image inside Minikube, so no registry is needed:

```bash
minikube image build -t hello-node:1.0 .
```

## 6. Deploy

Create the Secret first. Replace the sample value, and never commit real passwords to Git.

```bash
kubectl create secret generic hello-secret --from-literal=DB_PASSWORD='change-me'
kubectl apply -f k8s.yaml
kubectl rollout status deployment/hello-node
kubectl get all
```

## 7. Test load balancing

```bash
minikube service hello-node --url
```

Keep that terminal open. In a second terminal, replace `<URL>` with the address shown:

```bash
for i in {1..10}; do curl -s <URL>; echo; done
```

The `pod` value changes between requests. The split is not necessarily even.

## 8. Self-healing and scaling

```bash
kubectl get pods
kubectl delete pod <pod-name>     # a replacement is created automatically
kubectl get pods

kubectl scale deployment hello-node --replicas=5
kubectl get pods
```

Running `kubectl apply -f k8s.yaml` again returns the count to 3.

## 9. Change configuration

Edit `APP_MESSAGE` in `k8s.yaml`, for example to `"Hello from version 2"`, then:

```bash
kubectl apply -f k8s.yaml
kubectl rollout restart deployment/hello-node
kubectl rollout status deployment/hello-node
```

The restart is needed because running Pods do not pick up new environment variables.

## 10. Release a new version and roll back

Add a field to the JSON response in `server.js`:

```js
    version: "1.1",
```

Build the new image:

```bash
minikube image build -t hello-node:1.1 .
```

Change the image in `k8s.yaml` to `hello-node:1.1`, then:

```bash
kubectl apply -f k8s.yaml
kubectl rollout status deployment/hello-node
```

Roll back:

```bash
kubectl rollout history deployment/hello-node
kubectl rollout undo deployment/hello-node
kubectl rollout status deployment/hello-node
```

- `undo` returns to the previous revision, so check that it was a working one.
- It does not restore ConfigMap or Secret values.
- It does not edit `k8s.yaml`. Set the image back to `1.0`, or the next `apply` deploys 1.1 again.

## 11. Troubleshooting

```bash
kubectl get pods
kubectl describe pod <pod-name>
kubectl logs <pod-name>
```

| Symptom | Cause and fix |
|---|---|
| `Cannot connect to the Docker daemon` | Start Docker Desktop |
| `SVC_UNREACHABLE ... no running pod` | The Pod is not ready yet; wait, then retry |
| `CreateContainerConfigError` | A referenced ConfigMap or Secret is missing or misnamed; check `envFrom` |
| `ImagePullBackOff` | The image tag was not built or cannot be downloaded |
| `CrashLoopBackOff` | The app is exiting; check the logs |
| `secrets "hello-secret" already exists` | The Secret is already there; no action needed |
| `exceeded its progress deadline` | New Pods did not become ready; fix the cause and apply again |
| `zsh: command not found: rollout` | Start the command with `kubectl` |

`Ctrl+C` during `kubectl rollout status` only stops watching; the rollout continues.

## 12. Clean up

```bash
kubectl delete -f k8s.yaml
kubectl delete secret hello-secret
minikube stop
```

To remove the cluster completely:

```bash
minikube delete
```

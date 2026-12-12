FROM node:24-alpine
WORKDIR /app
COPY package.json server.mjs meeting-store.mjs engine.mjs transcription.mjs demo.txt ./
COPY public ./public
RUN mkdir data && chown node:node data
USER node
ENV HOST=0.0.0.0
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
CMD ["node","server.mjs"]

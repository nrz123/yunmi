const esbuild=require('esbuild'),path=require('node:path')
const version=require('./extension/manifest.json').version
esbuild.build({entryPoints:{'editor-bundle':path.join(__dirname,'editor/index.jsx'),'data-bundle':path.join(__dirname,'data/index.js')},bundle:true,loader:{'.js':'jsx'},outdir:path.join(__dirname,'extension'),entryNames:'[name]',nodePaths:[path.join(__dirname,'node_modules')],define:{'process.env.NODE_ENV':'"production"','__YUNMI_BUILD_VERSION__':JSON.stringify(version)},charset:'utf8',minify:true,legalComments:'none'}).catch(()=>process.exit(1))

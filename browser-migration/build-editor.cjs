const esbuild=require('esbuild'),path=require('node:path')
esbuild.build({entryPoints:[path.join(__dirname,'editor/index.jsx')],bundle:true,loader:{'.js':'jsx'},outdir:path.join(__dirname,'extension'),entryNames:'editor-bundle',nodePaths:[path.join(__dirname,'node_modules')],define:{'process.env.NODE_ENV':'"production"'},minify:true,legalComments:'none'}).catch(()=>process.exit(1))

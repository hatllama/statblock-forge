// node one.js <file>: the full imported character, as JSON
const fs=require('fs'),path=require('path'),vm=require('vm');const R=path.resolve(__dirname,'../..');
const {PARSER_FILES}=require(path.join(R,'tools/parser-files.js'));['js/spell-data.js',...PARSER_FILES,'js/sheet-reader.js'].forEach(f=>vm.runInThisContext(fs.readFileSync(path.join(R,f),'utf8'),{filename:f}));
const r=SheetReader.read(fs.readFileSync(process.argv[2],'utf8'),{id:'x'});console.log(JSON.stringify(r,null,1));

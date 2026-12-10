module.exports = function(RED) {
    const EventEmitter = require('events').EventEmitter;
    require('events').EventEmitter.defaultMaxListeners = 800;
    const https = require('https');
    //const http = require('http');
    const nibeData = new EventEmitter()
    const nibe = require('nibepi')
    var serialPort = "";
    var tcp_host = "";
    var tcp_port = "";
    let text = require('./language-SE.json')
    let translate = require('./translate.json')
    var series = "";
    var systems = {};
    let adjust = [];
    let hP;
    let weatherOffset = {};
    let indoorOffset = {};
    let priceOffset = {};
    let savedGraph = {};
    let savedData = {};
    const SunCalc = require('suncalc');
    const suncalc = (data) => {
        var times = SunCalc.getTimes(data.timestamp, data.lat, data.lon);
        return times;
    }
    const toTimestamp = (strDate) => {
        var datum = Date.parse(strDate);
        return Number((datum).toFixed());
    }
    const initiateCore = (host,port,cb) => {
        nibe.initiateCore(host,port, (err,data) => {
            if(err) console.log(err);
            nibe.core = data;
            cb(null,true);
        });
    }
    let timer = {};
    function updateConfig(category,parameter,data) {
        let config = nibe.getConfig();
        if(config[category]!==undefined && config[category][parameter]!==undefined) {
            if(config[category][parameter]!==data) {
                config[category][parameter] = data;
                // Config has changed
                nibeData.emit(`config_${category}`,config[category]);
                nibe.setConfig(config);
            }
        }
    }
    const curveAdjust = (type,system,data) => {
        let curveadjust;
        if(hP!==undefined) {
            curveadjust = hP['curveadjust_'+system];
        }
        var newSystem = true;
        for( var i = 0; i < adjust.length; i++){
            if(adjust[i].system===system) {
                let newType = true;
                let newData = false;
                for( var o = 0; o < adjust[i].data.length; o++){
                    if(adjust[i].data[o].name===type) {
                        adjust[i].data[o].data = data;
                        newType = false;
                        newData = true;
                    }
                }
                if(newType===true) {
                    adjust[i].data.push({name:type,data:data});
                }
                if(newData===true) {
                    // Set new curveadjust
                    let out = 0;
                    let run = false;
                    if(timer[system]!==undefined && timer[system]._idleTimeout>0) {
                        clearTimeout(timer[system]);
                        run = true;
                    } else {
                        run = true;
                    }
                    if(run===true) {
                        timer[system] = setTimeout((i) => {
                            for( var o = 0; o < adjust[i].data.length; o++){
                                out = out+adjust[i].data[o].data;
                            }
                            out = out;
                            nibe.reqData(curveadjust).then(result => {
                                let config = nibe.getConfig();
                                if(config.home===undefined) {
                                    config.home = {};
                                    nibe.setConfig(config);
                                }
                                if(config.home['adjust_'+system]!==undefined) {
                                    // Ignore a broken stored value instead of turning the whole result into NaN.
                                    let adjust = Number(config.home['adjust_'+system]);
                                    if(Number.isFinite(adjust)) out = out+adjust;
                                }
                                if(out>10) out = 10;
                                if(out<-10) out = -10;
                                if(out>(result.data+0.75)) {
                                    out = Math.round(out);
                                    if(result.data!==(out)) {
                                        nibe.setData(curveadjust,out,(err,result) => {
                                            if(err) return console.log(err);
                                            let save = {
                                                titel:"Curveadjustment",
                                                register:'curveadjust',
                                                info:"NibePis total adjustment of the curve",
                                                raw_data:out,
                                                data:out,
                                                unit:"°C",
                                                icon_name:"fa-thermometer-three-quarters"
                                            }
                                            savedData['curveadjust'] = save;
                                            saveDataGraph('curveadjust',Date.now(),save.raw_data)
                                        });
                                    }
                                } else if(out<(result.data-0.75)) {
                                    out = Math.round(out);
                                    if(result.data!==(out)) {
                                        nibe.setData(curveadjust,out,(err,result) => {
                                            if(err) return console.log(err);
                                            let save = {
                                                titel:"Curveadjustment",
                                                register:'curveadjust',
                                                info:"NibePis total adjustment of the curve",
                                                raw_data:out,
                                                data:out,
                                                unit:"°C",
                                                icon_name:"fa-thermometer-three-quarters"
                                            }
                                            savedData['curveadjust'] = save;
                                            saveDataGraph('curveadjust',Date.now(),save.raw_data)
                                        });
                                    }
                                }
                            }).catch(console.log)
                                
                        }, 5000,i);
                    }
                }
                newSystem = false;
            }
        }
        if(newSystem===true) {
            adjust.push({system:system,data:[{name:type,data:data}]})
            curveAdjust(type,system,data);
        }
    }
    const getList = [];
    function clearList(plugin,system) {
        const promise = new Promise((resolve,reject) => {
            for( var i = 0; i < getList.length; i++){
                if(getList[i].system===system) {
                    for( var j = 0; j < getList[i].registers.length; j++){
                        if(getList[i].registers[j].plugin!==undefined) {
                            let len = getList[i].registers[j].plugin.length;
                            for( var k = 0; k <len ; k++){
                                if(getList[i].registers[j].plugin[k]===plugin) {
                                    getList[i].registers[j].plugin.splice(k,1);
                                    if(getList[i].registers[j].plugin.length===0) {
                                        getList[i].registers.splice(j,1);
                                    }
                                }
                            }
                        }
                        
                    }
                }
            }
            
            resolve(true);
        });
        return promise;
    }
    async function initiatePlugin(arrData,plugin,system="s1") {
        let arr = arrData.slice();
        const promise = new Promise((resolve,reject) => {
            clearList(plugin,system).then(result => {
                var newSystem = true;
                
                for( var i = 0; i < arr.length; i++){
                    if(arr[i].register===undefined) {
                        arr[i].register = hP[arr[i].topic];
                    }
                    for( var o = 0; o < getList.length; o++){
                        
                        if(getList[o].system===system) {
                            // System exists, moving on.
                            newSystem = false;
                                // Looking for the register from the incoming array.
                                let regI = getList[o].registers.findIndex(regI => regI.register == arr[i].register);
                                if(regI===-1) {
                                    // Register dont exist, adding new register.
                                    let newArr = arr[i];
                                    // Adding the plugin name to the first array
                                    newArr.plugin = [plugin];
                                    getList[o].registers.push(newArr);
                                } else {
                                    // The register already exists, checking if the plugin is already added and gets the index.
                                    let regP = getList[o].registers[regI].plugin.findIndex(regP => regP == plugin);
                                    if(getList[o].registers[regI].name===undefined) getList[o].registers[regI].name = arr[i].name;
                                    if(getList[o].registers[regI].topic===undefined) getList[o].registers[regI].topic = arr[i].topic;
                                    if(regP===-1) {
                                        getList[o].registers[regI].plugin.push(plugin);
                                    } else {

                                    }
                                }
                            
                        }
                    }
                }
                let checkReg = hP['supply_'+system];
                function checkRMU() {
                    if(plugin=="rmu") {
                        nibe.reqData(hP['startHW_rmu_'+system]).then(data => {
                            if(data!==undefined) {
                                let regN = getList.findIndex(regN => regN.system == 's1');
                                if(regN!==-1) {
                                for( var i = 0; i < arr.length; i=i+1){
                                    let regI = getList[regN].registers.findIndex(regI => regI.register == arr[i].register);
                                    if(regI===-1) {
                                        let newArr = arr[i];
                                        newArr.plugin = [plugin];
                                        getList[regN].registers.push(newArr);
                                    } else {
                                        if(getList[regN].registers[regI].topic===undefined) getList[regN].registers[regI].topic = arr[i].topic;
                                        if(getList[regN].registers[regI].name===undefined) getList[regN].registers[regI].name = arr[i].name;
                                        let regP = getList[regN].registers[regI].plugin.findIndex(regP => regP == plugin);
                                        if(regP===-1) {
                                            getList[regN].registers[regI].plugin.push(plugin);
                                        } else {

                                        }
                                    }
                                    }
                                }
                                resolve(true)
                            } else {
                                return reject(false); 
                            }
                        }).catch((err) => {
                            return reject(false)
                        })
                    } else {
                        //sendError('System',`System S${system.replace('s','')} ${text.sys_not_connected}`);
                        //return reject(false);
                    }
                }
                if(newSystem===true) {
                    let regN = getList.findIndex(regN => regN.system == system);
                    if(regN===-1) {
                        checkRMU();
                        nibe.reqData(checkReg).then(data => {
                            if(data.data<-3276) {
                                checkRMU();
                                return reject(false);
                            } else {
                                systems[system] = true;
                                if(plugin=="fan") {
                                    nibe.reqData(hP.bs1_flow).then(data => {
                                        if(data.data<-3276) {
                                            return reject(false);
                                        } else {
                                            let regN = getList.findIndex(regN => regN.system == system);
                                if(regN===-1) {
                                    getList.push({system:system,registers:[]});
                                    for( var i = 0; i < arr.length; i=i+1){
                                        let regI = getList.findIndex(regI => regI.system == system);
                                        let newArr = arr[i];
                                        newArr.plugin = [plugin];
                                        getList[regI].registers.push(newArr);
                                    }
                                } else {
                                    for( var i = 0; i < arr.length; i=i+1){
                                    let regI = getList[regN].registers.findIndex(regI => regI.register == arr[i].register);
                                    if(regI===-1) {
                                        let newArr = arr[i];
                                        newArr.plugin = [plugin];
                                        getList[regN].registers.push(newArr);
                                    } else {
                                        if(getList[regN].registers[regI].topic===undefined) getList[regN].registers[regI].topic = arr[i].topic;
                                        if(getList[regN].registers[regI].name===undefined) getList[regN].registers[regI].name = arr[i].name;
                                        let regP = getList[regN].registers[regI].plugin.findIndex(regP => regP == plugin);
                                        if(regP===-1) {
                                            getList[regN].registers[regI].plugin.push(plugin);
                                        } else {

                                        }
                                    }
                                    }
                                }
                                resolve(true)
                                        }
                                    },(error => {
                                        return reject(false);
                                    }));
                            } else {
                                let regN = getList.findIndex(regN => regN.system == system);
                                if(regN===-1) {
                                    getList.push({system:system,registers:[]});
                                    for( var i = 0; i < arr.length; i=i+1){
                                        let regI = getList.findIndex(regI => regI.system == system);
                                        let newArr = arr[i];
                                        newArr.plugin = [plugin];
                                        getList[regI].registers.push(newArr);
                                    }
                                } else {
                                    for( var i = 0; i < arr.length; i=i+1){
                                    let regI = getList[regN].registers.findIndex(regI => regI.register == arr[i].register);
                                    if(regI===-1) {
                                        let newArr = arr[i];
                                        newArr.plugin = [plugin];
                                        getList[regN].registers.push(newArr);
                                    } else {
                                        if(getList[regN].registers[regI].topic===undefined) getList[regN].registers[regI].topic = arr[i].topic;
                                        if(getList[regN].registers[regI].name===undefined) getList[regN].registers[regI].name = arr[i].name;
                                        let regP = getList[regN].registers[regI].plugin.findIndex(regP => regP == plugin);
                                        if(regP===-1) {
                                            getList[regN].registers[regI].plugin.push(plugin);
                                        } else {

                                        }
                                    }
                                    }
                                }
                                resolve(true)
                            }
                                
                            }
                        }).catch((err) => {
                            checkRMU();
                            return reject(false);
                        });
                        
                    } else {
                        checkRMU();
                        nibe.reqData(checkReg).then(data => {
                            if(data.data<-3276) {
                                checkRMU();
                                return reject(false);
                            } else {
                                systems[system] = true;
                                if(plugin=="fan") {
                                    nibe.reqData(hP.bs1_flow).then(data => {
                                        if(data.data<-3276) {
                                            return reject(false);
                                        } else {
                                            resolve(true)
                                        }
                                    }).catch((err) => {
                                        return reject(false);
                                    });
                            } else {
                                resolve(true)
                            }
                            }
                        }).catch((err) => {
                            checkRMU();
                            return reject(false);
                        });
                        
                    }
                } else {
                    checkRMU();
                    nibe.reqData(checkReg).then(data => {
                        if(data.data<-3276) {
                            checkRMU();
                            return reject(false);
                        } else {
                            systems[system] = true;
                            if(plugin=="fan") {
                                nibe.reqData(hP.bs1_flow).then(data => {
                                    if(data.data<-3276) {
                                        return reject(false);
                                    } else {
    
                                    }
                                },(error => {
                                    return reject(false);
                                }));
                        } else {
                            resolve(true)
                        }
                        }
                    }).catch((err) => {
                        checkRMU();
                        return reject(false);
                    });
                    
                }
        })
    });
    return promise;
}
    async function updateData(hourly=false) {
        let timeNow = Date.now();
        /*
        Check emitters
        let events = nibeData.eventNames()
        console.log(JSON.stringify(events,null,2));
        for (const item of events) {
            let count = nibeData.listenerCount(item)
            console.log(`Eventname: ${item}, Count: ${count}`);
        }*/
        for (const item of getList) {
            const array = [];
            let result = {timestamp:timeNow};
            result.system = item.system;
            if(weatherOffset[item.system]===undefined) weatherOffset[item.system] = 0;
            if(indoorOffset[item.system]===undefined) indoorOffset[item.system] = 0;
            if(priceOffset[item.system]===undefined) priceOffset[item.system] = 0;
            result.indoorOffset = indoorOffset[item.system];
            result.weatherOffset = weatherOffset[item.system];
            result.priceOffset = priceOffset[item.system];
            for( var i = 0; i < item.registers.length; i++){
                if(item.registers[i].source!==undefined) {
                    if(item.registers[i].source=="mqtt") {
                        await nibe.getMQTTData(item.registers[i].register).then(atad => {
                            let data = Object.assign({}, atad);
                            let config = nibe.getConfig();
                            let sensor_timeout;
                            if(config.home===undefined) {
                                config.home = {};
                                nibe.setConfig(config);
                            }
                            if(config.home.sensor_timeout!==undefined && config.home.sensor_timeout!=="" && config.home.sensor_timeout!==0) {
                                sensor_timeout = data.timestamp+(config.home.sensor_timeout*60000);
                            } else if(config.home.sensor_timeout===0 || config.home.sensor_timeout===undefined || config.home.sensor_timeout==="") {
                                sensor_timeout = timeNow;
                            } else {
                                sensor_timeout = data.timestamp+(60*60000);
                            }
                            if(timeNow>sensor_timeout) {
                                sendError(text.extra_sensor,`${text.extra_sensor} ${item.registers[i].name} ${text.not_updated}`)
                            } else {
                                data.system = item.system;
                                data.timestamp = timeNow;
                                data.name = item.registers[i].name;
                                data.topic = item.registers[i].register;
                                result[item.registers[i].register] = data;
                                array.push(data)
                            }
                            
                        },(error => {
                            sendError(text.extra_sensor,`${text.extra_sensor} ${item.registers[i].name} ${text.no_values}`)
                        }));
                    } else if(item.registers[i].source=="tibber") {
                        console.log('Tibber Data request');
                    } else if(item.registers[i].source=="nibe") {
                            await getNibeData(item.registers[i].register).then(atad => {
                                let data = Object.assign({}, atad);
                                data.system = item.system;
                                data.name = item.registers[i].name;
                                data.topic = item.registers[i].topic;
                                result[item.registers[i].topic] = data;
                                array.push(data)
                            }).catch(console.log)
                    }
                }
            }
            runIndoor(result,array);
            runPrice(result,array);
            runRMU(result,array);
            if(hourly===true) {
                result.array = array;
                runWeather(result);
            } else {
                result.array = array;
                if(nibe.getConfig().weather['enable_'+item.system]===true) {
                    nibeData.emit('pluginWeather',result);
                }
            }
            nibeData.emit('updateGraph');
        }
      }
        const checkWind = (array,hours) => {
        var output = {};
        let config = nibe.getConfig();
        if(config.weather===undefined) {
            config.weather = {};
            nibe.setConfig(config);
        }
          if(config.weather.wind_enable!==undefined && config.weather.wind_enable===true) {
            
            var wind_speed_arr = [];
            var wind_gust_arr = [];
            var temp_arr = [];
            var feel_arr = [];
            var direction_arr = [];
            for( var o = 0; o < 49; o++){
                let timestamp = toTimestamp(array[o].validTime)
                let speed = array[o].parameters.find(speed => speed.name == "ws");
                let dir = array[o].parameters.find(dir => dir.name == "wd");
                let gust = array[o].parameters.find(gust => gust.name == "gust");
                let temp = array[o].parameters.find(temp => temp.name == "t");
                speed = speed.values[0];
                gust = gust.values[0];
                temp = temp.values[0];
                dir = dir.values[0];
                let direction = 0;
                let factor = 1;
                if(((1 <= dir) && (dir <= 45)) || ((315 <= dir) && (dir <= 360))) {
                    direction = -1;
                    if(config.weather.wind_factor_n===undefined) config.weather.wind_factor_n = 0; nibe.setConfig(config);
                    factor = config.weather.wind_factor_n;
                } else if(136 <= dir && dir <= 225) {
                    direction = -2;
                    if(config.weather.wind_factor_s===undefined) {config.weather.wind_factor_s = 0; nibe.setConfig(config);}
                    factor = config.weather.wind_factor_s;
                } else if(226 <= dir && dir <= 314) {
                    direction = -3;
                    if(config.weather.wind_factor_w===undefined) {config.weather.wind_factor_w = 0; nibe.setConfig(config);}
                    factor = config.weather.wind_factor_w;
                } else if(46 <= dir && dir <= 135) {
                    direction = -4;
                    if(config.weather.wind_factor_e===undefined) {config.weather.wind_factor_e = 0; nibe.setConfig(config);}
                    factor = config.weather.wind_factor_e;
                }
                let v = Math.pow(speed, 0.16);
                feel = Number((13.12+(0.6215*temp)-(13.956*v)+(0.48669*temp*v)).toFixed(2));
                if(feel>0) {
                    feel = Number((feel/factor).toFixed(2));
                    if(feel>temp) {
                        feel = temp;
                    }
                } else {
                    feel = Number((feel*factor).toFixed(2));
                    if(feel>temp) {
                        feel = temp;
                    }
                }
                if(speed<2 || temp>10 || speed>35 || direction===0) feel = temp;
                wind_speed_arr.push({x:timestamp,y:Number(speed)});
                wind_gust_arr.push({x:timestamp,y:Number(gust)});
                temp_arr.push({x:timestamp,y:Number(temp)});
                feel_arr.push({x:timestamp,y:feel});
                direction_arr.push({x:timestamp,y:direction});
                    if(o===hours) {
                        output.feel = feel;
                    }
            }
                wind_speed_arr.sort((a, b) => (a.x > b.x) ? 1 : -1)
                wind_gust_arr.sort((a, b) => (a.x > b.x) ? 1 : -1)
                temp_arr.sort((a, b) => (a.x > b.x) ? 1 : -1)
                feel_arr.sort((a, b) => (a.x > b.x) ? 1 : -1)
                direction_arr.sort((a, b) => (a.x > b.x) ? 1 : -1)
                output.graph = [
                    {
                        "series":["Vindhastighet","Byvind","Utomhustemp","Köldeffekt","Riktning"],
                        "data":[wind_speed_arr,wind_gust_arr,temp_arr,feel_arr,direction_arr],
                        "labels":["Vindhastighet","Byvind","Utomhustemp","Köldeffekt","Riktning"]
                    }];
          } else {
              output.feel = undefined;
              output.graph = [];
          }
            return output;
        }
        // Wind chill from Open-Meteo hourly arrays (wind in m/s, same formula and factors as checkWind).
        const checkWindMeteo = (times, speedArr, tempArr, dirArr, hours) => {
            var output = {};
            let config = nibe.getConfig();
            if(config.weather===undefined) {
                config.weather = {};
                nibe.setConfig(config);
            }
            if(config.weather.wind_enable!==true || !Array.isArray(times)) {
                output.feel = undefined;
                output.graph = [];
                return output;
            }
            const factors = {
                n: config.weather.wind_factor_n || 0,
                s: config.weather.wind_factor_s || 0,
                w: config.weather.wind_factor_w || 0,
                e: config.weather.wind_factor_e || 0,
            };
            var wind_speed_arr = [];
            var temp_arr = [];
            var feel_arr = [];
            var direction_arr = [];
            const count = Math.min(times.length, 49);
            for (let o = 0; o < count; o++) {
                const timestamp = times[o]*1000;
                const speed = Number(speedArr[o]);
                const temp = Number(tempArr[o]);
                const dir = Number(dirArr[o]);
                let direction = 0;
                let factor = 1;
                if(((1 <= dir) && (dir <= 45)) || ((315 <= dir) && (dir <= 360))) { direction = -1; factor = factors.n; }
                else if(136 <= dir && dir <= 225) { direction = -2; factor = factors.s; }
                else if(226 <= dir && dir <= 314) { direction = -3; factor = factors.w; }
                else if(46 <= dir && dir <= 135) { direction = -4; factor = factors.e; }
                const v = Math.pow(speed, 0.16);
                let feel = Number((13.12+(0.6215*temp)-(13.956*v)+(0.48669*temp*v)).toFixed(2));
                if(feel>0) {
                    feel = (factor!==0) ? Number((feel/factor).toFixed(2)) : temp;
                } else {
                    feel = Number((feel*factor).toFixed(2));
                }
                if(feel>temp) feel = temp;
                if(!Number.isFinite(feel) || speed<2 || temp>10 || speed>35 || direction===0) feel = temp;
                wind_speed_arr.push({x:timestamp,y:speed});
                temp_arr.push({x:timestamp,y:temp});
                feel_arr.push({x:timestamp,y:feel});
                direction_arr.push({x:timestamp,y:direction});
                if(o===hours) output.feel = feel;
            }
            if(output.feel===undefined && hours<tempArr.length) output.feel = Number(tempArr[hours]);
            output.graph = [
                {
                    "series":["Vindhastighet","Utomhustemp","Köldeffekt","Riktning"],
                    "data":[wind_speed_arr,temp_arr,feel_arr,direction_arr],
                    "labels":["Vindhastighet","Utomhustemp","Köldeffekt","Riktning"]
                }];
            return output;
        }
    const runWeather = async (val) => {
        nibe.log(`Startar Prognosreglering`, 'weather', 'debug');
        let timeNow = Date.now();
        //var val = Object.assign({}, result);
        let config = nibe.getConfig();
        if (config.weather === undefined) {
            config.weather = {};
            nibe.setConfig(config);
        }
        if (config.weather !== undefined && config.weather['enable_' + val.system] === true) {
            if (config.weather.enable_up === undefined) {
                config.weather.enable_up = true
                nibe.setConfig(config);
            }
            if (config.weather.enable_down === undefined) {
                config.weather.enable_down = true
                nibe.setConfig(config);
            }
            let outside = val.outside.data;
            nibe.log(`Current outside temperature: ${outside}`, 'weather', 'debug');
            if (val['heatcurve_' + val.system] === undefined) {
                console.log('Hämtar värmekurva manuellt.')
                val['heatcurve_' + val.system] = await getNibeData(hP['heatcurve_' + val.system]).catch(console.log)
            }
            let heatcurve = val['heatcurve_' + val.system].data;
            nibe.log(`Current heat curve: ${heatcurve}`, 'weather', 'debug');
            let setOffset = val.weatherOffset;
            let lon = config.home.lon;
            let lat = config.home.lat;
            // Forecast provider: "openmeteo" (default; worldwide, no key needed) or "smhi" (Nordic countries only).
            const provider = (config.weather.provider === 'smhi') ? 'smhi' : 'openmeteo';
            nibe.log(`Coordinates: (lat ${config.home.lat}, lon ${config.home.lon}), provider ${provider}`, 'weather', 'debug');
            if (lon !== undefined && lat !== undefined && lon != "" && lat != "") {
                if (provider === 'openmeteo') {
                    let requestAddress = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&models=best_match&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto&forecast_days=3&timeformat=unixtime&cell_selection=nearest&wind_speed_unit=ms`;
                    nibe.log(`Requesting Open-Meteo forecast: ${requestAddress}`, 'weather', 'debug');

                    https.get(requestAddress, (resp) => {
                        let data = '';
                        resp.on('data', (chunk) => { data += chunk; });

                        resp.on('end', () => {
                            if (resp.statusCode === 200) {
                                let json;
                                try {
                                    json = JSON.parse(data);
                                } catch (err) {
                                    nibe.log(`JSON parsing error: ${err.message}`, 'weather', 'error');
                                    return;
                                }

                                // ?? Vollst ndige Rohdaten
                                nibe.log(`Open-Meteo RAW response: ${JSON.stringify(json)}`, 'weather', 'debug');

                                if (!json || !json.current || !json.hourly || !Array.isArray(json.hourly.time)) {
                                    nibe.log(`Open-Meteo response without current/hourly data`, 'weather', 'error');
                                    return;
                                }
                                // ?? CURRENT Werte loggen
                                nibe.log(`Current temperature: ${json.current.temperature_2m}`, 'weather', 'debug');
                                nibe.log(`Current weather code: ${json.current.weather_code}`, 'weather', 'debug');
                                nibe.log(`Current wind speed: ${json.current.wind_speed_10m}`, 'weather', 'debug');
                                nibe.log(`Current wind direction: ${json.current.wind_direction_10m}`, 'weather', 'debug');

                                // ?? Stundenkonfiguration
                                let hours = config.home['hours_' + val.system] || 1;
                                nibe.log(`Forecast hours ahead: ${hours}`, 'weather', 'debug');

                                // ?? Zeit-Array und Indexberechnung
                                const nowUnix = Math.floor(Date.now() / 1000);
                                const baseTimes = json.hourly.time;
                                nibe.log(`Hourly time array: ${JSON.stringify(baseTimes)}`, 'weather', 'debug');
                                const nowIndex = baseTimes.findIndex(t => t >= nowUnix);
                                nibe.log(`Now index: ${nowIndex}`, 'weather', 'debug');

                                if (nowIndex === -1) {
                                    nibe.log(`No matching time found in forecast`, 'weather', 'error');
                                    return;
                                }

                                let forecastIndex = nowIndex + hours;
                                if (forecastIndex >= json.hourly.temperature_2m.length) {
                                    forecastIndex = json.hourly.temperature_2m.length - 1;
                                    nibe.log(`Forecast index capped to ${forecastIndex}`, 'weather', 'warn');
                                }

                                // ??? Prognosedaten loggen
                                const tempNow = json.current.temperature_2m;
                                const tempPredicted = json.hourly.temperature_2m[forecastIndex];
                                const weatherPredicted = json.hourly.weather_code[forecastIndex];
                                const windSpeedArr = json.hourly.wind_speed_10m;
                                const windDirArr = json.hourly.wind_direction_10m;
                                const tempArr = json.hourly.temperature_2m;

                                nibe.log(`tempNow: ${tempNow}`, 'weather', 'info');
                                nibe.log(`tempPredicted: ${tempPredicted}`, 'weather', 'info');
                                nibe.log(`weatherPredicted: ${weatherPredicted}`, 'weather', 'info');
                                nibe.log(`windSpeedArr: ${JSON.stringify(windSpeedArr)}`, 'weather', 'debug');
                                nibe.log(`windDirArr: ${JSON.stringify(windDirArr)}`, 'weather', 'debug');
                                nibe.log(`tempArr: ${JSON.stringify(tempArr)}`, 'weather', 'debug');

                                // ?? Windberechnung (optional)
                                let windSet = 0;
                                if (config.weather.wind_enable === true) {
                                    const wind = checkWindMeteo(json.hourly.time, windSpeedArr, tempArr, windDirArr, forecastIndex);
                                    windSet = wind.feel;
                                    val.windGraph = wind.graph;
                                    nibe.log(`windSet (chill): ${windSet}`, 'weather', 'debug');
                                }

                                    // ?? Sonnenstand ermitteln
                                const forecastUnix = json.hourly.time[forecastIndex]; // dieser ist bereits in "Europe/Berlin"
                                const astro = SunCalc.getTimes(new Date(forecastUnix * 1000), lat, lon);

                            // Jetzt: beide Zeiten in UTC vergleichen
                                const sunrise = astro.sunrise.getTime() / 1000;
                                const sunset = astro.sunset.getTime() / 1000;
                                const sun = forecastUnix > sunrise && forecastUnix < sunset;
                                nibe.log(`Sunrise: ${sunrise}, Sunset: ${sunset}, Forecast time: ${forecastUnix}, Is day: ${sun}`, 'weather', 'debug');

                                // ?? Sonnenfaktor
                                let sunFactor = 0;
                                if (config.weather.sun_enable === true && sun) {
                                    if (weatherPredicted === 0) sunFactor = config.weather.clear ?? 0;
                                    else if (weatherPredicted === 1) sunFactor = config.weather.mostly_clear ?? 0;
                                    else if (weatherPredicted === 2) sunFactor = config.weather.half_clear ?? 0;
                                    nibe.log(`Applied sun factor: ${sunFactor}`, 'weather', 'info');
                                }

                                // ?? Validierungen
                                if (outside === undefined || heatcurve === undefined) {
                                    if (outside === undefined) nibe.log(`Missing outside temperature`, 'weather', 'error');
                                    if (heatcurve === undefined) nibe.log(`Missing heatcurve`, 'weather', 'error');
                                    return;
                                }
                                if (heatcurve === 0) {
                                    nibe.log(`Forecast adjust not allowed with custom heatcurve`, 'weather', 'error');
                                    return;
                                }

                                if (config.weather.forecast_adjust === undefined) {
                                    config.weather.forecast_adjust = false;
                                    nibe.setConfig(config);
                                }

                                let adjustedPredicted = tempPredicted;
                                if (config.weather.forecast_adjust === true) {
                                    val.unfiltredTemp = { payload: tempPredicted, timestamp: forecastUnix * 1000 };
                                    saveDataGraph('weather_unfilterd_' + val.system, forecastUnix * 1000, tempPredicted, true);
                                    adjustedPredicted = Number(((outside - tempNow) + tempPredicted).toFixed(2));
                                    if (windSet !== undefined)
                                        windSet = Number(((outside - tempNow) + windSet).toFixed(2));
                                    nibe.log(`Adjusted predicted: ${adjustedPredicted}, adjusted windSet: ${windSet}`, 'weather', 'debug');
                                }

                                // ?? Offset berechnen
                                let setOffset;
                                if (config.weather.wind_enable === true) {
                                    setOffset = Number(((outside - windSet - sunFactor) * (heatcurve * 1.2 / 10) / ((heatcurve / 10) + 1)).toFixed(2));
                                } else {
                                    setOffset = Number(((outside - adjustedPredicted - sunFactor) * (heatcurve * 1.2 / 10) / ((heatcurve / 10) + 1)).toFixed(2));
                                }

                                // ?? Grenzen pr fen
                                if (setOffset > 0 && config.weather.enable_up === false) setOffset = 0;
                                if (setOffset < 0 && config.weather.enable_down === false) setOffset = 0;
                                nibe.log(`Final setOffset: ${setOffset}`, 'weather', 'info');

                                // ??  bernehmen
                                curveAdjust('weather', val.system, setOffset);
                                weatherOffset[val.system] = setOffset;
                                val.weatherOffset = setOffset;

                                const timeNow = Date.now();
                                saveDataGraph('weather_forecast_' + val.system, forecastUnix * 1000, adjustedPredicted, true);
                                saveDataGraph('weather_offset_' + val.system, timeNow, setOffset, true);

                                // ??? Innenf hler
                                let inside;
                                if (config.weather['sensor_' + val.system]) {
                                    let index = val.array.findIndex(i => i.name == config.weather['sensor_' + val.system]);
                                    if (index !== -1) inside = val.array[index];
                                }
                                if (!inside) inside = val['inside_' + val.system];
                                if (inside && inside.data > -3276) {
                                    saveDataGraph('weather_sensor_' + val.system, timeNow, inside.data, true);
                                    val.weatherSensor = inside;
                                }

                                // ?? Fertig
                                nibeData.emit('pluginWeather', val);

                            } else {
                                nibe.log(`Open-Meteo request failed with status: ${resp.statusCode}`, 'weather', 'error');
                            }
                        });

                    }).on("error", (err) => {
                        nibe.log(`Open-Meteo request error: ${err.message}`, 'weather', 'error');
                    });
                }
                else {
                    https.get(`https://opendata-download-metfcst.smhi.se/api/category/pmp3g/version/2/geotype/point/lon/${lon}/lat/${lat}/data.json`, (resp) => {
                        let data = '';
                        resp.on('data', (chunk) => {
                            data += chunk;
                        });
                        resp.on('end', () => {
                            if (resp.statusCode === 200) {
                                let hours = config.home['hours_' + val.system];
                                let time = Number((Date.now()).toFixed()) + (hours * 3600000);
                                const astro = suncalc({ lat: lat, lon: lon, timestamp: time })
                                var sunrise = toTimestamp(astro.sunrise) / 1000;
                                var sunset = toTimestamp(astro.sunset) / 1000;
                                var sunTime = Number((Date.now() / 1000).toFixed()) + (hours * 3600);
                                let sun;
                                if (sunTime > sunrise && sunTime < sunset) {
                                    nibe.log(`När prognosen infaller är det dag.`, 'weather', 'debug');
                                    sun = true;
                                } else {
                                    nibe.log(`När prognosen infaller är det inte dag.`, 'weather', 'debug');
                                    sun = false;
                                }
                                data = JSON.parse(data);
                                let wind = checkWind(data.timeSeries, hours);
                                let windSet = wind.feel;
                                var tempPredicted = data.timeSeries[hours].parameters.find(tempPredicted => tempPredicted.name == "t");
                                var tempNow = data.timeSeries[0].parameters.find(tempNow => tempNow.name == "t");
                                var weatherPredicted = data.timeSeries[hours].parameters.find(weatherPredicted => weatherPredicted.name == "Wsymb2");
                                tempPredicted = tempPredicted.values[0];
                                weatherPredicted = Number(weatherPredicted.values[0]);
                                var sunFactor = 0;
                                if (config.weather.sun_enable !== undefined && config.weather.sun_enable === true) {
                                    nibe.log(`Solfaktor aktiverad`, 'weather', 'debug');
                                    if (weatherPredicted === 1 && sun === true) {
                                        if (config.weather.clear === undefined) { config.weather.clear = 0; nibe.setConfig(config); }
                                        sunFactor = config.weather.clear;
                                    } else if (weatherPredicted === 2 && sun === true) {
                                        if (config.weather.mostly_clear === undefined) { config.weather.mostly_clear = 0; nibe.setConfig(config); }
                                        sunFactor = config.weather.mostly_clear;
                                    } else if (weatherPredicted === 3 && sun === true) {
                                        if (config.weather.half_clear === undefined) { config.weather.half_clear = 0; nibe.setConfig(config); }
                                        sunFactor = config.weather.half_clear;
                                    }
                                    nibe.log(`Aktuell solfaktor är: ${sunFactor}`, 'weather', 'debug');
                                }
                                if (outside === undefined || heatcurve === undefined) {
                                    if (outside === undefined) nibe.log(`Saknar värde från utomhusgivare`, 'weather', 'error');
                                    if (heatcurve === undefined) nibe.log(`Saknar värde från värmekurva`, 'weather', 'error');
                                    return;
                                }
                                if (heatcurve === 0) {
                                    nibe.log(`Prognosreglering fungerar inte med egen värmekurva.`, 'weather', 'error');
                                    return;
                                }
                                if (config.weather.forecast_adjust === undefined) {
                                    config.weather.forecast_adjust = false;
                                    nibe.setConfig(config);
                                }
                                if (config.weather.forecast_adjust === true) {
                                    val.unfiltredTemp = { payload: tempPredicted, timestamp: toTimestamp(data.timeSeries[hours].validTime) };
                                    saveDataGraph('weather_unfilterd_' + val.system, toTimestamp(data.timeSeries[hours].validTime), tempPredicted, true)
                                    tempPredicted = Number(((outside - (tempNow.values[0])) + tempPredicted).toFixed(2));
                                    if (windSet !== undefined) windSet = Number(((outside - tempNow.values[0]) + windSet).toFixed(2));
                                }
                                if (config.weather.wind_enable !== undefined && config.weather.wind_enable === true) {
                                    nibe.log(`Vindstyrning aktiverad. Köldeffekt: ${windSet} grader`, 'weather', 'debug');
                                    setOffset = Number(((outside - windSet - sunFactor) * (heatcurve * 1.2 / 10) / ((heatcurve / 10) + 1)).toFixed(2));
                                } else {
                                    setOffset = Number(((outside - tempPredicted - sunFactor) * (heatcurve * 1.2 / 10) / ((heatcurve / 10) + 1)).toFixed(2));
                                }
                                // Lägg in blockering om höjning eller sänkning
                                nibe.log(`Kollar om det är tillåtet att sänkas eller höjas.`, 'weather', 'debug');
                                if (setOffset > 0) {
                                    if (config.weather.enable_up === false) {
                                        nibe.log(`Ej tillåtet att höja.`, 'weather', 'debug');
                                        setOffset = 0
                                    }
                                } else {
                                    if (config.weather.enable_down === false) {
                                        nibe.log(`Ej tillåtet att sänka.`, 'weather', 'debug');
                                        setOffset = 0
                                    }
                                }
                                nibe.log(`Utför kurvjustering, värde: ${setOffset}`, 'weather', 'debug');
                                curveAdjust('weather', val.system, setOffset);
                                val.windGraph = wind.graph;
                                val.weatherOffset = setOffset;
                                weatherOffset[val.system] = setOffset;
                                val.predictedNow = { payload: tempNow.values[0], timestamp: toTimestamp(data.timeSeries[0].validTime) };
                                val.predictedLater = { payload: tempPredicted, timestamp: toTimestamp(data.timeSeries[hours].validTime) };
                                saveDataGraph('weather_forecast_' + val.system, toTimestamp(data.timeSeries[hours].validTime), tempPredicted, true);
                                nibe.log(`Sparar värde för prognos. (${tempPredicted} grader)`, 'weather', 'debug');
                                saveDataGraph('weather_offset_' + val.system, timeNow, val.weatherOffset, true);
                                nibe.log(`Sparar värde för kurvjustering. (${val.weatherOffset})`, 'weather', 'debug');
                                let inside;
                                if (config.weather['sensor_' + val.system] !== undefined && config.weather['sensor_' + val.system] !== "") {
                                    let index = val.array.findIndex(i => i.name == config.weather['sensor_' + val.system]);
                                    if (index !== -1) {
                                        inside = val.array[index];
                                    }
                                }
                                if (inside === undefined) inside = val['inside_' + val.system];
                                if (inside === undefined || inside.data < -3276) {
                                    nibe.log(`Ingen inomhusgivare vald eller felaktigt värde.`, 'weather', 'debug');
                                    //server.sendError('Prognosreglering',`Inomhusgivare saknas (${data.system}).`);
                                }
                                val.weatherSensor = inside;
                                if (inside === undefined) inside = val['inside_' + val.system];
                                if (inside !== undefined && inside.data > -3276) {
                                    nibe.log(`Sparar värde för vald inomhusgivare (${inside.data} grader)`, 'weather', 'debug');
                                    saveDataGraph('weather_sensor_' + val.system, timeNow, inside.data, true);
                                }

                                nibeData.emit('pluginWeather', val);
                            } else {
                                nibe.log(`Väderleverantör svarar inte, problem med uppkopplingen eller felaktigt angivna koordinater`, 'weather', 'error');
                                if (weatherOffset[val.system] !== 0) {
                                    nibe.log(`Sätter kurvjustering till 0`, 'weather', 'debug');
                                    curveAdjust('weather', val.system, 0);
                                    weatherOffset[val.system] = 0;
                                }
                                saveDataGraph('weather_offset_' + val.system, timeNow, 0, true);
                            }
                        });

                    }).on("error", (err) => {
                        nibe.log(err.message, 'weather', 'error');
                    });
                }
            } else {
                nibe.log(`Inga koordinater inlagda.`, 'weather', 'error');
                if (weatherOffset[val.system] !== 0) {
                    nibe.log(`Sätter kurvjustering till 0`, 'weather', 'debug');
                    curveAdjust('weather', val.system, 0);
                    weatherOffset[val.system] = 0;
                }
                saveDataGraph('weather_offset_' + val.system, timeNow, 0, true);
            }
        } else {
            nibe.log(`Prognosreglering inte aktiverat`, 'weather', 'debug');
            if (weatherOffset[val.system] !== 0) {
                nibe.log(`Sätter kurvjustering till 0`, 'weather', 'debug');
                curveAdjust('weather', val.system, 0);
                weatherOffset[val.system] = 0;
            }
            saveDataGraph('weather_offset_' + val.system, timeNow, 0, true);
        }

    }
    const indoorArray = [];
    const runIndoor = (data,array) => {
        var timeNow = Date.now();
        //let data = Object.assign({}, result);
        let conf = nibe.getConfig();
        let inside_enable = data['inside_enable_'+data.system];
        let inside;
        if(conf.indoor===undefined) {
            conf.indoor = {};
            nibe.setConfig(conf);
        }
        if((inside_enable!==undefined && inside_enable.data!==undefined && inside_enable.data===1) || (conf.indoor['enable_'+data.system]!==undefined && conf.indoor['enable_'+data.system]===true)) {
            if(conf.indoor['enable_'+data.system]!==undefined && conf.indoor['enable_'+data.system]===true) {
                if(conf.indoor['sensor_'+data.system]!==undefined && conf.indoor['sensor_'+data.system]!=="") {
                let index = array.findIndex(i => i.name == conf.indoor['sensor_'+data.system]);
                if(index!==-1) {
                    inside = array[index];
                }
            }
            }
        if(inside===undefined) inside = data['inside_'+data.system];
        if(inside===undefined || inside.data===undefined || inside.data<4) {
            sendError('Inomhusreglering',`Inomhusgivare saknas (${data.system}), avbryter...`);
            return;
        }
        data.indoorSensor = inside;
        saveDataGraph('indoor_sensor_'+data.system,timeNow,inside.data,true)
        let inside_set = data['inside_set_'+data.system];
        let factor = data['inside_factor_'+data.system];
        let dM = data.dM;
        let dMstart = data.dMstart;
        // Calculate setpoint accuracy
        if(inside!==undefined) {
            indoorArray.unshift({set:inside_set.data,act:inside.data});
            if(indoorArray.length>=2016) indoorArray.pop();
            let sum = 0;
            for (const arr of indoorArray) {
                sum = sum+(arr.act/arr.set)
            }
            let result = sum/(indoorArray.length);
            data.accuracy = result;
        }
        // Restore degree minutes if the inside conditions are good.
        if(conf.system.pump!=="F370" && conf.system.pump!=="F470") {
            if(conf.indoor.dm_reset_enable===true) {
                if(conf.indoor.dm_reset_value===undefined) {
                    conf.indoor.dm_reset_value = -140;
                    nibe.setConfig(conf);
                }
                if((conf.indoor.dm_reset_enable_stop!==undefined && conf.indoor.dm_reset_enable_stop===true) && inside.data-conf.indoor.dm_reset_stop_diff > inside_set.data) {
                    if((dM.data<(dMstart.data+conf.indoor.dm_reset_value) || (dM.data > dMstart.data && dM.data < 50))) {
                        nibe.setData(dM.register,100);
                    }
                } else if((inside.data-conf.indoor.dm_reset_slow_diff > inside_set.data)) {
                    if(dM.data<(dMstart.data+conf.indoor.dm_reset_value)) {
                        nibe.setData(dM.register,dMstart.data);
                    }
                }
            }
        } else {
            // Non compatible heatpump
            if(conf.indoor.dm_reset_enable===true) {
                conf.indoor.dm_reset_enable = false;
                nibe.setConfig(conf);
            }
            if(conf.indoor.dm_reset_enable_stop===true) {
                conf.indoor.dm_reset_enable_stop = false;
                nibe.setConfig(conf);
            }
        }
            if(conf.indoor['enable_'+data.system]!==undefined && conf.indoor['enable_'+data.system]===true) {
                var setOffset = Number((((inside_set.data)-inside.data)*factor.data).toFixed(2));
                data.indoorOffset = setOffset;
                indoorOffset[data.system] = setOffset;
                curveAdjust('indoor',data.system,setOffset);
            } else {
                if(indoorOffset[data.system]!==0) {
                    indoorOffset[data.system] = 0;
                    curveAdjust('indoor',data.system,0);
                }
                data.indoorOffset = 0;
            }
            saveDataGraph('indoor_offset_'+data.system,timeNow,setOffset,true)
            nibeData.emit('pluginIndoor',data);
        } else {
            if(indoorOffset[data.system]!==0) {
                indoorOffset[data.system] = 0;
                curveAdjust('indoor',data.system,0);
            }
            data.indoorOffset = 0;
            saveDataGraph('indoor_offset_'+data.system,timeNow,setOffset,true)
        }
    }
    const priceAdjustCurve = async (dataIn) => {
        var data = Object.assign({}, dataIn);
        let system = data.system;
        let inside = data.priceSensor;
        nibe.log(`Startar elprisjustering priceAdjustCurve() för ${data.system}`,'price','debug');
        let config = nibe.getConfig();
        
        if(config.price===undefined) {
            config.price = {};
            nibe.setConfig(config);
        }
        if(config.price['temp_low_'+system]===undefined) {
            config.price['temp_low_'+system] = 0;
            nibe.setConfig(config);
        }
        if(data.price_level===undefined) {
            var hw_level = data.hw_price_level.data
            var heat_level = data.heat_price_level.data
            let hw_enable = config.price.hotwater_enable;
            let heat_enable = config.price['enable_heat_'+system];
            // Justera VV
             if(hw_level!==undefined && hw_level!==0) {
                var hw_adjust;
                nibe.log(`Varmvatten: ${hw_enable}`,'price','debug');
                if(hw_level=="VERY_CHEAP") {
                    nibe.log(`Nivån är väldigt billig`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) {
                        hw_adjust = Number(config.price.hotwater_very_cheap);
                    }
           
                    
                } else if(hw_level=="CHEAP") {
                    nibe.log(`Nivån är billig`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) {
                        hw_adjust = Number(config.price.hotwater_cheap);
                    }
                    
                } else if(hw_level=="NORMAL") {
                    nibe.log(`Nivån är normal`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) {
                        hw_adjust = Number(config.price.hotwater_normal);
                    }
                } else if(hw_level=="EXPENSIVE") {
                    nibe.log(`Nivån är dyr`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) {
                        hw_adjust = Number(config.price.hotwater_expensive);
                    }
                } else if(hw_level=="VERY_EXPENSIVE") {
                    nibe.log(`Nivån är väldigt dyr`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) {
                        hw_adjust = Number(config.price.hotwater_very_expensive);
                    }

                }
                if(hw_adjust!==undefined) {
                    nibe.reqData(hP.hw_mode).then(result => {
                        if(result.raw_data!==hw_adjust) nibe.setData(hP.hw_mode,hw_adjust);
                    }).catch(console.log)
                }
            } else {
                sendError('Elprisreglering',`Kunde ej hämta prisnivå från värmepumpen eller funktion avstängd.`);
                
                
            }
            // Justera värme
            if(heat_level!==undefined && heat_level!==0) {
                let temp_diff = config.price['temp_low_'+system];
                let heat_adjust = 0;
                
                nibe.log(`Värme: ${heat_enable}`,'price','debug');
                if(data['inside_set_'+system]!==undefined) {
                    nibe.log(`Lägsta inomhustemperatur: ${data['inside_set_'+system].data+temp_diff} grader`,'price','debug');
                }
                if(heat_level=="VERY_CHEAP") {
                    nibe.log(`Nivån är väldigt billig`,'price','debug');
    
                    if(heat_enable!==undefined && heat_enable===true) if(config.price['heat_very_cheap_'+system]!==undefined) heat_adjust = config.price['heat_very_cheap_'+system];
                } else if(heat_level=="CHEAP") {
                    nibe.log(`Nivån är billig`,'price','debug');
                    if(heat_enable!==undefined && heat_enable===true) if(config.price['heat_cheap_'+system]!==undefined) heat_adjust = config.price['heat_cheap_'+system];
                } else if(heat_level=="NORMAL") {
                    nibe.log(`Nivån är normal`,'price','debug');
                    if(config.price['heat_normal_'+system]!==undefined) heat_adjust = config.price['heat_normal_'+system];
                } else if(heat_level=="EXPENSIVE") {
                    nibe.log(`Nivån är dyr`,'price','debug');

                    if(inside!==undefined && (inside.data>(data['inside_set_'+system].data+temp_diff)) || config.price['enable_temp_'+system]===undefined || config.price['enable_temp_'+system]===false) {
                    if(heat_enable!==undefined && heat_enable===true) {
                        if(config.price['heat_expensive_'+system]!==undefined) {
                            heat_adjust = config.price['heat_expensive_'+system];
                            nibe.log(`Justerar värmen ${heat_adjust}`,'price','debug');
                        }
                    }
                    }
                } else if(heat_level=="VERY_EXPENSIVE") {
                    nibe.log(`Nivån är väldigt dyr`,'price','debug');
                    if(heat_enable!==undefined && heat_enable===true) {
                        if(inside!==undefined && (inside.data>(data['inside_set_'+system].data+temp_diff)) || config.price['enable_temp_'+system]===undefined || config.price['enable_temp_'+system]===false) {
                            if(config.price['heat_very_expensive_'+system]!==undefined) heat_adjust = config.price['heat_very_expensive_'+system];
                        }
                    }
                }
                // With NIBE's own price adaption the curve is moved by the pump; nibepi only limits the
                // compressor at expensive levels.
                let lockSignal = heat_adjust;
                if(config.price.source=="nibe") {
                    lockSignal = (heat_level=="EXPENSIVE" || heat_level=="VERY_EXPENSIVE") ? -1 : 0;
                }
                if(config.price.enable_freq===true) {
                    await lockFreq({heat:lockSignal}).then(result => {
                        if(result!==null) nibe.log(`Frekvensen sänkt till ${result} hz`,'price','debug');
                        if(result===null) nibe.log(`Frekvensen ej längre sänkt`,'price','debug');
                    }).catch(async err => {
                        nibe.log(err,'price','debug');
                        blockAdditive({heat:lockSignal}).then(result => {
                        }).catch(async err => {
                            nibe.log(`Värmepump stödjer inte stopp via gradminuter`,'price','debug');
                        })
                    })
                } else if(config.price.enable_dM_reset) {
                    blockAdditive({heat:lockSignal}).then(result => {
                    }).catch(async err => {
                        nibe.log(`Värmepump stödjer inte stopp via gradminuter`,'price','debug');
                    })
                }
                nibe.log(`Quelle laut config: ${config.price?.source}`, 'price', 'debug');

                if(config.price.source=="nibe") {
                    heat_adjust = 0;
                }
                priceOffset[system] = heat_adjust;
                curveAdjust('price',system,heat_adjust);
            } else {
                sendError('Elprisreglering',`Kunde ej hämta prisnivå från värmepumpen eller funktion avstängd.`);
                if(priceOffset[system]!==0) {
                    priceOffset[system] = 0;
                    curveAdjust('price',system,0);
                }
                
            }
        } else {
            let level = data.price_level.data;
            if(level!==undefined && level!==0) {
                let hw_enable = config.price.hotwater_enable;
                let heat_enable = config.price['enable_heat_'+system];
                let temp_diff = config.price['temp_low_'+system];
                let hw_adjust;
                let heat_adjust = 0;
                
                nibe.log(`Varmvatten: ${hw_enable}, Värme: ${heat_enable}`,'price','debug');
                if(data['inside_set_'+system]!==undefined) {
                    nibe.log(`Lägsta inomhustemperatur: ${data['inside_set_'+system].data+temp_diff} grader`,'price','debug');
                }
                if(level=="VERY_CHEAP") {
                    nibe.log(`Nivån är väldigt billig`,'price','debug');
    
                    if(hw_enable!==undefined && hw_enable===true) hw_adjust = Number(config.price.hotwater_very_cheap);
                    if(heat_enable!==undefined && heat_enable===true) {
                        if(config.price['heat_very_cheap_'+system]!==undefined) heat_adjust = config.price['heat_very_cheap_'+system];
                        if(config.system.pump!=="F370" && config.system.pump!=="F470") {
                            if(heat_adjust!==0) {
                                if(data.dM===undefined) {
                                    data.dM = await getNibeData(hP['dM']).catch(console.log)
                                }
                                if(data.dM.data > 0 && data.dM.data > data.dMstart.data+25) {
                                    nibe.log(`Ställer in gradminuter nära start ${data.dMstart.data+25}`,'price','debug');
                                    nibe.setData(hP['dM'],(data.dMstart.data+25));
                                }
                                
                            }
                        }
                    }
                } else if(level=="CHEAP") {
                    nibe.log(`Nivån är billig`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) hw_adjust = Number(config.price.hotwater_cheap);
                    if(heat_enable!==undefined && heat_enable===true) {
                        if(config.price['heat_cheap_'+system]!==undefined) heat_adjust = config.price['heat_cheap_'+system];
                        if(config.system.pump!=="F370" && config.system.pump!=="F470") {
                            if(heat_adjust!==0) {
                                if(data.dM===undefined) {
                                    data.dM = await getNibeData(hP['dM']).catch(console.log);
                                }
                                if(data.dM.data > 0 && data.dM.data > data.dMstart.data+25) {
                                    nibe.log(`Ställer in gradminuter nära start ${data.dMstart.data+25}`,'price','debug');
                                    nibe.setData(hP['dM'],(data.dMstart.data+25));
                                }
                            }
                        }
                    }
                } else if(level=="NORMAL") {
                    nibe.log(`Nivån är normal`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) hw_adjust = Number(config.price.hotwater_normal);
                    if(config.price['heat_normal_'+system]!==undefined) heat_adjust = config.price['heat_normal_'+system];
                } else if(level=="EXPENSIVE") {
                    
                    nibe.log(`Nivån är dyr`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) hw_adjust = Number(config.price.hotwater_expensive);
                    if(inside!==undefined && (inside.data>(data['inside_set_'+system].data+temp_diff)) || config.price['enable_temp_'+system]===undefined || config.price['enable_temp_'+system]===false) {
                    if(heat_enable!==undefined && heat_enable===true) {
                        if(config.price['heat_expensive_'+system]!==undefined) {
                            heat_adjust = config.price['heat_expensive_'+system];
                            nibe.log(`Justerar värmen ${heat_adjust}`,'price','debug');
                        }
                    }
                    }
                } else if(level=="VERY_EXPENSIVE") {
                    nibe.log(`Nivån är väldigt dyr`,'price','debug');
                    if(hw_enable!==undefined && hw_enable===true) hw_adjust = Number(config.price.hotwater_very_expensive);
                    if(heat_enable!==undefined && heat_enable===true) {
                        if(inside!==undefined && (inside.data>(data['inside_set_'+system].data+temp_diff)) || config.price['enable_temp_'+system]===undefined || config.price['enable_temp_'+system]===false) {
                            if(config.price['heat_very_expensive_'+system]!==undefined) heat_adjust = config.price['heat_very_expensive_'+system];
                        }
                    }
                }
                if(config.price.enable_freq===true) {
                    await lockFreq({heat:heat_adjust}).then(result => {
                        if(result!==null) nibe.log(`Frekvensen sänkt till ${result} hz`,'price','debug');
                        if(result===null) nibe.log(`Frekvensen ej längre sänkt`,'price','debug');
                    }).catch(async err => {
                        nibe.log(err,'price','debug');
                        blockAdditive({heat:heat_adjust}).then(result => {
                        
                        }).catch(async err => {
                            nibe.log(`Värmepump stödjer inte stopp via gradminuter`,'price','debug');
                        })
                    })
                } else if(config.price.enable_dM_reset) {
                    blockAdditive({heat:heat_adjust}).then(result => {
                    }).catch(async err => {
                        nibe.log(`Värmepump stödjer inte stopp via gradminuter`,'price','debug');
                    })
                }
                priceOffset[system] = heat_adjust;
                curveAdjust('price',system,heat_adjust);
                if(hw_adjust!==undefined) {
                    nibe.reqData(hP.hw_mode).then(result => {
                        if(result.raw_data!==hw_adjust) nibe.setData(hP.hw_mode,hw_adjust);
                    }).catch(console.log)
                }
            } else {
                sendError('Elprisreglering',`Kunde ej hämta prisnivå från värmepumpen.`);
                if(priceOffset[system]!==0) {
                    priceOffset[system] = 0;
                    await lockFreq({heat:0}).then(result => {
                        if(result!==null) nibe.log(`Frekvensen sänkt till ${result} hz`,'price','debug');
                        if(result===null) nibe.log(`Frekvensen ej längre sänkt `,'price','debug');
                    }).catch(async err => {
                        nibe.log(err,'price','debug');
                        blockAdditive({heat:0}).then(result => {
                        
                        }).catch(async err => {
                            nibe.log(`Värmepump stödjer inte stopp via gradminuter`,'price','debug');
                        })
                    })
                    curveAdjust('price',system,0);
                }
                
            }
        }
        
    }
    let nibeGraph = [];
    let nibeGraphAdjust = [];
    function nibeBuildGraph(data,system) {
        if(data.price_level.raw_data!==0) {
            if(nibeGraph.length>600) nibeGraph.shift();
            if(nibeGraphAdjust.length>600) nibeGraphAdjust.shift();
            let config = nibe.getConfig();
            if(config.price===undefined) {
                config.price = {};
                nibe.setConfig(config);
            }
            let heat_enable = config.price['enable_heat_'+system];
            var heat_adjust = 0;
            if(data.price_level.data=="CHEAP") {
                if(heat_enable!==undefined && heat_enable===true) if(config.price['heat_cheap_'+system]!==undefined) heat_adjust = config.price['heat_cheap_'+system];
            } else if(data.price_level.data=="NORMAL") {
                if(heat_enable!==undefined && heat_enable===true) if(config.price['heat_normal_'+system]!==undefined) heat_adjust = config.price['heat_normal_'+system];
            } else if(data.price_level.data=="EXPENSIVE") {
                if(heat_enable!==undefined && heat_enable===true) if(config.price['heat_expensive_'+system]!==undefined) heat_adjust = config.price['heat_expensive_'+system];
            }
            nibeGraph.push({x:data.price_current.timestamp,y:Number(data.price_current.data)});
            nibeGraphAdjust.push({x:data.price_current.timestamp,y:Number(heat_adjust)})
            nibeGraph.sort((a, b) => (a.x > b.x) ? 1 : -1)
            nibeGraphAdjust.sort((a, b) => (a.x > b.x) ? 1 : -1)
            var sendArray = [
                {
                    "series":["Pris","Kurvjustering"],
                    "data":[nibeGraph,nibeGraphAdjust],
                    "labels":["Pris","Kurvjustering"]
                }];
            let result = {values:sendArray,system:system};
            return result;
        } else {
            let result = {values:[],system:system};
            return result;
        }
        
    }
    function priceBuildPoolGraph(prices,system) {
        let config = nibe.getConfig();
        if(config.price===undefined) {
            config.price = {};
            nibe.setConfig(config);
        }
        var priceArray = prices.prices
        priceArray.sort(function(a,b){return a.value - b.value});

        var valueArray = [];
        var adjustArray = [];
        for( var o = 0; o < priceArray.length; o++){
            let timestamp = priceArray[o].ts
            var adjust = 0;
            let value = Number((priceArray[o].value/100).toFixed(2));
            if(config.price[`${priceArray[o].level}_POOL_HEAT`]!==undefined) {
                adjust = config.price[`${priceArray[o].level}_POOL_HEAT`]
            }
            valueArray.push({x:timestamp,y:Number(value)});
            adjustArray.push({x:timestamp,y:Number(adjust.toFixed(2))})
            
        }
        valueArray.sort((a, b) => (a.x > b.x) ? 1 : -1)
        adjustArray.sort((a, b) => (a.x > b.x) ? 1 : -1)

        var sendArray = [
            {
                "series":["Pris","Kurvjustering"],
                "data":[valueArray,adjustArray],
                "labels":["Pris","Kurvjustering"]
            }];
        let result = {values:sendArray,system:system};
        return result;
    }
    function priceaiBuildGraph(heat,hw,data,prio_add_enable) {
        var system = data.system
        let config = nibe.getConfig();
        if(config.price===undefined) {
            config.price = {};
            nibe.setConfig(config);
        }
        let heat_enable = config.price['enable_heat_'+system];
        var priceArrayHeat = heat.prices
        priceArrayHeat.sort(function(a,b){return a.value - b.value});
        var priceArrayHW = hw.prices
        priceArrayHW.sort(function(a,b){return a.value - b.value});

        var valueArray = [];
        var adjustArrayHeat = [];
        var adjustArrayHW = [];
        for( var o = 0; o < priceArrayHeat.length; o++){
            let timestamp = priceArrayHeat[o].ts
            var adjust = 0;
            let hotwater_adjust = Number(config.price.hotwater_normal);
            let value = Number((priceArrayHeat[o].value/100).toFixed(2));
            if(priceArrayHeat[o].level=="VERY_CHEAP") {
                hotwater_adjust = Number(config.price.hotwater_very_cheap);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_very_cheap_'+system]||0;
            } else if(priceArrayHeat[o].level=="CHEAP") {
                hotwater_adjust = Number(config.price.hotwater_cheap);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_cheap_'+system]||0;
            } else if(priceArrayHeat[o].level=="NORMAL") {
                hotwater_adjust = Number(config.price.hotwater_normal);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_normal_'+system]||0;
            } else if(priceArrayHeat[o].level=="EXPENSIVE") {
                hotwater_adjust = Number(config.price.hotwater_expensive);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_expensive_'+system]||0;
            } else if(priceArrayHeat[o].level=="VERY_EXPENSIVE") {
                hotwater_adjust = Number(config.price.hotwater_very_expensive);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_very_expensive_'+system]||0;
            }
            valueArray.push({x:timestamp,y:Number(value)});
            adjustArrayHeat.push({x:timestamp,y:Number(adjust.toFixed(2))})
            
        }
        for( var o = 0; o < priceArrayHW.length; o++){
            let timestamp = priceArrayHW[o].ts
            let hotwater_adjust = Number(config.price.hotwater_normal);
            if(priceArrayHW[o].level=="VERY_CHEAP") {
                hotwater_adjust = Number(config.price.hotwater_very_cheap);
            } else if(priceArrayHW[o].level=="CHEAP") {
                hotwater_adjust = Number(config.price.hotwater_cheap);
            } else if(priceArrayHW[o].level=="NORMAL") {
                hotwater_adjust = Number(config.price.hotwater_normal);
            } else if(priceArrayHW[o].level=="EXPENSIVE") {
                hotwater_adjust = Number(config.price.hotwater_expensive);
            } else if(priceArrayHW[o].level=="VERY_EXPENSIVE") {
                hotwater_adjust = Number(config.price.hotwater_very_expensive);
            }
            adjustArrayHW.push({x:timestamp,y:Number(hotwater_adjust.toFixed(2))})
            
        }
        valueArray.sort((a, b) => (a.x > b.x) ? 1 : -1)
        adjustArrayHeat.sort((a, b) => (a.x > b.x) ? 1 : -1)
        adjustArrayHW.sort((a, b) => (a.x > b.x) ? 1 : -1)

        var sendArray = [
            {
                "series":["Pris","Värmejustering","Varmvattenläge"],
                "data":[valueArray,adjustArrayHeat,adjustArrayHW],
                "labels":["Pris","Värmejustering","Varmvattenläge"]
            }];
            if(prio_add_enable!==undefined) {
                if(config.price.prio_enable===true) {
                    nibe.log(`Prioriterad tillsats är aktiverad som elprisreglering, skapar graf`,'price','debug');
                    var prioArray = [];
                    let fee = config.price.prio_tax+config.price.prio_transfer
                    let cop = config.price.prio_cop
                    let cost = config.price.prio_cost
                    for( var o = 0; o < priceArrayHeat.length; o++){
                        let timestamp = priceArrayHeat[o].ts
                        var adjust = 0;
                        let price = Number((priceArrayHeat[o].value).toFixed(2));
                        if(price+fee > cost*cop) {
                            // Reglering
                            prioArray.push({x:timestamp,y:10})
                        } else {
                            // Ingen reglering
                            prioArray.push({x:timestamp,y:0})

                        }
                    }
                    prioArray.sort((a, b) => (a.x > b.x) ? 1 : -1)
                    sendArray[0].series.push('Prio. tillsats')
                    sendArray[0].data.push(prioArray)
                    sendArray[0].labels.push('Prio. tillsats')
                }
            }
        let result = {values:sendArray,system:system};
        return result;
    }
    function tibberBuildGraph(tibber,system) {
        let config = nibe.getConfig();
        if(config.price===undefined) {
            config.price = {};
            nibe.setConfig(config);
        }
        if(config.price.tibber_home===undefined) {
            config.price.tibber_home = 0
            nibe.setConfig(config);
        }
        let heat_enable = config.price['enable_heat_'+system];
        var today = tibber.data.viewer.homes[config.price.tibber_home].currentSubscription.priceInfo.today;
        var tomorrow;
        if(tibber.data.viewer.homes[config.price.tibber_home].currentSubscription.priceInfo.tomorrow!==undefined) {
            tomorrow = tibber.data.viewer.homes[config.price.tibber_home].currentSubscription.priceInfo.tomorrow;
        }
        var priceArray = today.concat(tomorrow);
        priceArray.sort(function(a,b){return a.energy - b.energy});
        if(tibber.data.viewer.homes[config.price.tibber_home].currentSubscription.priceInfo.tomorrow!==undefined) {
            tomorrow = tibber.data.viewer.homes[config.price.tibber_home].currentSubscription.priceInfo.tomorrow;
        }
        var valueArray = [];
        var adjustArray = [];
        for( var o = 0; o < priceArray.length; o++){
            let timestamp = toTimestamp(priceArray[o].startsAt)
            var adjust = 0;
            let hotwater_adjust = Number(config.price.hotwater_normal);
            let value = Number(priceArray[o].energy.toFixed(2));
            if(priceArray[o].level=="VERY_CHEAP") {
                hotwater_adjust = Number(config.price.hotwater_very_cheap);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_very_cheap_'+system]||0;
            } else if(priceArray[o].level=="CHEAP") {
                hotwater_adjust = Number(config.price.hotwater_cheap);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_cheap_'+system]||0;
            } else if(priceArray[o].level=="NORMAL") {
                hotwater_adjust = Number(config.price.hotwater_normal);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_normal_'+system]||0;
            } else if(priceArray[o].level=="EXPENSIVE") {
                hotwater_adjust = Number(config.price.hotwater_expensive);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_expensive_'+system]||0;
            } else if(priceArray[o].level=="VERY_EXPENSIVE") {
                hotwater_adjust = Number(config.price.hotwater_very_expensive);
                if(heat_enable!==undefined && heat_enable===true) adjust = config.price['heat_very_expensive_'+system]||0;
            }
            valueArray.push({x:timestamp,y:Number(value)});
            adjustArray.push({x:timestamp,y:Number(adjust.toFixed(2))})
            
        }
        valueArray.sort((a, b) => (a.x > b.x) ? 1 : -1)
        adjustArray.sort((a, b) => (a.x > b.x) ? 1 : -1)

        var sendArray = [
            {
                "series":["Pris","Kurvjustering"],
                "data":[valueArray,adjustArray],
                "labels":["Pris","Kurvjustering"]
            }];
        let result = {values:sendArray,system:system};
        return result;
    }

///////##########################################################
// ##################################################################
// # START: Algoritm från energy.anerdins-iot.se (ORIGINAL-LOGIK)   #
// ##################################################################

function findTradingOpportunities(sortedPrices, originalData, config) {
    const opportunities = [];

    // ##################################################################
    // # START: KORRIGERING FÖR FLEXIBEL UPPLÖSNING                     #
    // ##################################################################
    let slotsInWindow = config.timeWindow; // Standardvärde ifall något går fel

    // Beräkna hur många minuter varje datapunkt representerar (60 för timme, 15 för kvart)
    if (originalData.length > 1) {
        const slotDurationMinutes = (originalData[1].ts - originalData[0].ts) / 60000;
        if (slotDurationMinutes > 0) {
            // Beräkna hur många "slots" som ryms i den angivna tidshorisonten i timmar
            slotsInWindow = Math.round((config.timeWindow * 60) / slotDurationMinutes);
        }
    }
    nibe.log(`[DEBUG Algorithm] Tidshorisont är ${config.timeWindow} timmar, vilket motsvarar ${slotsInWindow} datapunkter.`, 'price', 'debug');
    // ##################################################################
    // # SLUT: KORRIGERING                                              #
    // ##################################################################

    for (const lowPoint of sortedPrices) {
        let buyIndex = -1;
        for (let j = 0; j < originalData.length; j++) {
            if (lowPoint.ts === originalData[j].ts) {
                buyIndex = j;
                break;
            }
        }

        if (buyIndex === -1) continue;

         // Använder den nya, korrekt beräknade tidshorisonten
        const endIndex = Math.min(buyIndex + slotsInWindow, originalData.length);


        for (let sellIndex = buyIndex + 1; sellIndex < endIndex; sellIndex++) {
            const spread = originalData[sellIndex].value - lowPoint.value;

            if (spread > config.minSpread) {
                opportunities.push({
                    buy: lowPoint,
                    sell: originalData[sellIndex],
                    spread: spread
                });
            }
        }
    }
    const sortedOpportunities = opportunities.sort((a, b) => b.spread - a.spread);
    if (sortedOpportunities.length > 0) {
        nibe.log(`[DEBUG] Bästa funna affär: Köp för ${sortedOpportunities[0].buy.value.toFixed(2)} öre, Sälj för ${sortedOpportunities[0].sell.value.toFixed(2)} öre, Spread: ${sortedOpportunities[0].spread.toFixed(2)} öre`, 'price', 'debug');
    }
    return sortedOpportunities;
}

/**
 * Hittar den optimala kombinationen av handelsmöjligheter (ORIGINAL-VERSION)
 * @private
 */
function findOptimalCombination(opportunities) {
    if (opportunities.length === 0) return [];

    const combinations = [];

    // För varje möjlighet, bygg en kombination av icke-överlappande handel
    for (let i = 0; i < opportunities.length; i++) {
        const combination = [opportunities[i]];

        for (let j = 0; j < opportunities.length; j++) {
            if (i === j) continue;

            // Kontrollerar om en affär överlappar med någon i den nuvarande kombinationen
            const hasConflict = combination.some(trade =>
                trade.buy.ts === opportunities[j].buy.ts ||
                trade.sell.ts === opportunities[j].sell.ts ||
                trade.buy.ts === opportunities[j].sell.ts ||
                trade.sell.ts === opportunities[j].buy.ts
            );

            if (!hasConflict) {
                combination.push(opportunities[j]);
            }
        }

        const totalProfit = combination.reduce((sum, trade) => sum + trade.spread, 0);
        combinations.push({
            trades: combination,
            totalProfit: totalProfit
        });
    }

    // Returnera kombinationen med högst total profit
    combinations.sort((a, b) => b.totalProfit - a.totalProfit);
    //return combinations[0]?.trades || [];
    // KORRIGERING: Ersätter "combinations[0]?.trades" med en säkrare variant.
    return combinations.length > 0 ? combinations[0].trades : [];
}


function formatResult(optimalTrades) {
    const buyPoints = [];
    const sellPoints = [];

    for (const trade of optimalTrades) {
        buyPoints.push(trade.buy);
        sellPoints.push(trade.sell);
    }

    return {
        buy: buyPoints,
        sell: sellPoints
    };
}

function optimizeElectricityTrading(priceData, options = {}) {
    if (!Array.isArray(priceData) || priceData.length === 0) {
        return { buy: [], sell: [] };
    }

    const config = {
        timeWindow: Number(options.timeWindow) || 12,
        // KORRIGERAD: Använder 20 (ören) som standard, enligt originalet.
        minSpread: Number(options.minSpread) || 5
    };

    const sortedByPrice = [...priceData].sort((a, b) => a.value - b.value);
    const totalSpread = sortedByPrice[sortedByPrice.length - 1].value - sortedByPrice[0].value;

    if (totalSpread <= config.minSpread) {
        return { buy: [], sell: [] };
    }

    const tradingOpportunities = findTradingOpportunities(
        sortedByPrice,
        priceData,
        config
    );

    if (tradingOpportunities.length === 0) {
        return { buy: [], sell: [] };
    }

    const optimalCombination = findOptimalCombination(tradingOpportunities);
    return formatResult(optimalCombination);
}


//--------------------------------------------------------------------
//  DAILY LEVEL ASSIGNMENT WITH SEPARATED MEDIANS (TODAY / TOMORROW)
//--------------------------------------------------------------------

function log(...msg) {
    console.log("[LevelCalc]", ...msg);
}

//-----------------------------------------------------
// Hilfsfunktion: Datumsgrenzen heute / morgen bestimmen
//-----------------------------------------------------
function getDayBoundaries() {
    const now = new Date();
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
    const dayAfterTomorrow = new Date(today.getTime() + 48 * 60 * 60 * 1000);

    return {
        todayStart: today.getTime(),
        tomorrowStart: tomorrow.getTime(),
        afterTomorrowStart: dayAfterTomorrow.getTime()
    };
}

//-----------------------------------------------------
// Trades nach Tag aufteilen
//-----------------------------------------------------
function splitTradesByDay(optimalTrades) {
    const { todayStart, tomorrowStart, afterTomorrowStart } = getDayBoundaries();

    const today = { buy: [], sell: [] };
    const tomorrow = { buy: [], sell: [] };

    function classify(list, target) {
        for (const t of list) {
            const ts = new Date(t.date).getTime();

            if (ts >= todayStart && ts < tomorrowStart) {
                target.today.push(t);
            } else if (ts >= tomorrowStart && ts < afterTomorrowStart) {
                target.tomorrow.push(t);
            }
        }
    }

    classify(optimalTrades.buy, { today: today.buy, tomorrow: tomorrow.buy });
    classify(optimalTrades.sell, { today: today.sell, tomorrow: tomorrow.sell });

    return { today, tomorrow };
}

//-----------------------------------------------------
// Levelsets pro Tag bauen (Median-basiert)
//-----------------------------------------------------
function buildLevelSet(dayTrades, tag) {

    // BUY → VERY CHEAP / CHEAP
    const buySorted = [...dayTrades.buy].sort((a, b) => a.value - b.value);

    const buyMid = buySorted.length > 0
        ? Math.floor(buySorted.length / 2)
        : 0;

    // SELL → EXPENSIVE / VERY EXPENSIVE
    const sellSorted = [...dayTrades.sell].sort((a, b) => a.value - b.value);

    const sellMid = sellSorted.length > 0
        ? Math.floor(sellSorted.length / 2)
        : 0;

    // Logging
    log(`------ Median-Berechnung für ${tag} ------`);
    log(`Buy-Values (${dayTrades.buy.length}):`, buySorted.map(x => x.value));
    log(`Sell-Values (${dayTrades.sell.length}):`, sellSorted.map(x => x.value));

    if (buySorted.length > 0) {
        log(`Median BUY ${tag}:`, buySorted[buyMid].value);
    } else {
        log(`Keine BUY-Daten für ${tag}`);
    }

    if (sellSorted.length > 0) {
        log(`Median SELL ${tag}:`, sellSorted[sellMid].value);
    } else {
        log(`Keine SELL-Daten für ${tag}`);
    }

    return {
        veryCheap: new Set(buySorted.slice(0, buyMid).map(p => p.date)),
        cheap: new Set(buySorted.slice(buyMid).map(p => p.date)),
        expensive: new Set(sellSorted.slice(0, sellMid).map(p => p.date)),
        veryExpensive: new Set(sellSorted.slice(sellMid).map(p => p.date))
    };
}

//-----------------------------------------------------
// HAUPTFUNKTION – Komplettprozess für tägliche Level
//-----------------------------------------------------
function generateDailyMedianLevels(optimalTrades, priceData) {
    const days = splitTradesByDay(optimalTrades);

    const levelsToday = buildLevelSet(days.today, "HEUTE");
    const levelsTomorrow = buildLevelSet(days.tomorrow, "MORGEN");

    log("------------------------------------------------");
    log("Levels Heute:", {
        veryCheap: levelsToday.veryCheap.size,
        cheap: levelsToday.cheap.size,
        expensive: levelsToday.expensive.size,
        veryExpensive: levelsToday.veryExpensive.size
    });

    log("Levels Morgen:", {
        veryCheap: levelsTomorrow.veryCheap.size,
        cheap: levelsTomorrow.cheap.size,
        expensive: levelsTomorrow.expensive.size,
        veryExpensive: levelsTomorrow.veryExpensive.size
    });
    log("------------------------------------------------");

    return { levelsToday, levelsTomorrow };
}










// ##################################################################
// # SLUT: Algoritm                                                 #
// ##################################################################

// runPrice, nu med 15-min stöd. Priset för 4 kvartar räknas om till medelvärde för en timme. MIT PV DATEN ABGLEICH
async function runPrice(data,array) {
        
    nibe.log(`Startar elprisreglering runPrice()`,'price','debug');
    let config = nibe.getConfig();
    let inside;
    nibe.log(`Letar efter givare ${config.price['sensor_'+data.system]}`,'price','debug');
    if(config.price['sensor_'+data.system]!==undefined && config.price['sensor_'+data.system]!=="") {
        let index = array.findIndex(i => i.name == config.price['sensor_'+data.system]);
        if(index!==-1) {
            inside = array[index];
            nibe.log(`Sätter inomhusgivare ${config.price['sensor_'+data.system]}, ${inside.data} grader`,'price','debug');
        }
    }
    data.priceSensor = inside;
    if(config.price!==undefined && config.price.enable===true) {
        nibe.log(`Elprisreglering är aktiverad`,'price','debug');
        if(config.price.source=="tibber") {
            nibe.log(`Källan är Lokal AI via Tibber`,'price','debug');
            
            if(config.price.token === undefined || config.price.token === "") {
                sendError('Lokal AI',`Tibber Token krävs för att hämta prisdata.`);
                return;
            }

            try {
                const tibberToken = config.price.token;
                const tibberOptions = {
                    hostname: 'api.tibber.com',
                    port: 443,
                    path: '/v1-beta/gql',
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${tibberToken}`, 'Content-Type': 'application/json' }
                };
                
                const tibberRequest = JSON.stringify({
                    query: "{\
                        viewer {\
                            homes {\
                            currentSubscription {\
                                priceInfo(resolution: QUARTER_HOURLY) {\
                                today{\
                                    startsAt\
                                    total\
                                }\
                                tomorrow {\
                                    startsAt\
                                    total\
                                }\
                                }\
                            }\
                            }\
                        }\
                        }"
                });

                const priceResult = await getCloudData(tibberOptions, tibberRequest);
                if (!priceResult || !priceResult.data || !priceResult.data.viewer) {
                    nibe.log(`Tibber API returnerade ett fel eller ingen data. Svar: ${JSON.stringify(priceResult)}`, 'price', 'error');
                    sendError('Lokal AI', 'Kunde inte hämta prisdata från Tibber. Kontrollera token och abonnemang.');
                    return;
                }

                const priceInfo = priceResult.data.viewer.homes[config.price.tibber_home || 0].currentSubscription.priceInfo;
                
                const quarterlyPriceList = (priceInfo.today || []).concat(priceInfo.tomorrow || []);


                // ###############################################################
                // # PV integration: local generation (price.pv_host / pv_port)   #
                // ###############################################################
                try {
                    const http = require('http');

                    // --- 1️⃣ PV-Daten abrufen ---
                    async function getLocalPVData() {
                        return new Promise((resolve, reject) => {
                            const req = http.request({
                                hostname: config.price.pv_host,
                                port: Number(config.price.pv_port) || 80,
                                path: config.price.pv_path || '/api/tariff/solar',
                                method: 'GET',
                                timeout: 4000
                            }, res => {
                                let data = '';
                                res.on('data', chunk => (data += chunk));
                                res.on('end', () => {
                                    try {
                                        const json = JSON.parse(data);
                                        resolve(json);
                                    } catch (e) {
                                        reject(`Fel vid JSON-tolkning: ${e}`);
                                    }
                                });
                            });

                            req.on('error', err => reject(err));
                            req.on('timeout', () => {
                                req.destroy();
                                reject('Timeout vid hämtning av PV-data');
                            });
                            req.end();
                        });
                    }

                    let pvResult = null;
                    try {
                        // Optional: config.price.pv_enable, pv_host, pv_port, pv_path, pv_levels.
                        if(config.price.pv_enable===true && config.price.pv_host) pvResult = await getLocalPVData();
                    } catch (err) {
                        nibe.log(`Kunde inte hämta PV-data: ${err}`, 'price', 'warn');
                    }

                    if (config.price.pv_enable!==true || !config.price.pv_host) {
                        nibe.log('PV integration off (price.pv_enable / price.pv_host).', 'price', 'debug');
                    } else if (!pvResult || !pvResult.rates || !Array.isArray(pvResult.rates)) {
                        nibe.log('Ingen giltig PV-data mottagen – fortsätter med Tibber-data.', 'price', 'warn');
                    } else {
                        nibe.log(`Hämtade ${pvResult.rates.length} PV-datapunkter. Synkroniserar med Tibber...`, 'price', 'debug');

                        const pvRates = pvResult.rates;

                        // --- 2️⃣ Zeitzonenabgleich anhand Tibber-Daten ---
                        const tzOffsetMatch = quarterlyPriceList[0].startsAt.match(/([+-]\d{2}:\d{2})$/);
                        const tibberOffset = tzOffsetMatch ? tzOffsetMatch[1] : '+00:00';

                        function normalizePVTime(pvIso) {
                            if (!pvIso) return null;
                            if (pvIso.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(pvIso)) {
                                return pvIso;
                            }
                            return `${pvIso}${tibberOffset}`;
                        }

                        // --- 3️⃣ PV-Zeiten normalisieren ---
                        const pvRatesNormalized = pvRates.map(pv => ({
                            ...pv,
                            startTs: new Date(normalizePVTime(pv.start)).getTime(),
                            endTs: new Date(normalizePVTime(pv.end)).getTime()
                        }));

                        // --- 4️⃣ 15-Minuten-Abgleich PV ↔ Tibber ---
                        let adjustedCount = 0;
                        let matchedCount = 0;

                        for (let i = 0; i < quarterlyPriceList.length; i++) {
                            const tibber = quarterlyPriceList[i];
                            const tibberTime = new Date(tibber.startsAt).getTime();

                            // PV-Punkt mit nächstliegender Zeit (±5 Minuten) suchen
                            const pv = pvRatesNormalized.find(p => {
                                const diffMin = Math.abs(p.startTs - tibberTime) / 60000;
                                return diffMin <= 5;
                            });

                            if (pv) {
                                matchedCount++;
                                // PV surplus: replace the grid price by the given price (highest threshold first).
                                const pvLevels = (Array.isArray(config.price.pv_levels) && config.price.pv_levels.length)
                                    ? config.price.pv_levels : [{min_w:3000, price:0.09}, {min_w:2000, price:0.18}];
                                const level = [...pvLevels].sort((a, b) => b.min_w - a.min_w).find(l => pv.value > l.min_w);
                                if (level !== undefined) {
                                    tibber.total = Number(level.price);
                                    adjustedCount++;
                                }
                            }
                        }

                        nibe.log(
                            `PV-integration klar: ${adjustedCount}/${matchedCount} kvart ersatta med PV-pris`,
                            'price',
                            'info'
                        );
                    }

                } catch (err) {
                    nibe.log(`Fel vid PV-integrering: ${err}`, 'price', 'error');
                }






                if (quarterlyPriceList.length === 0) {
                    nibe.log('Ingen prisdata alls tillgänglig.', 'price', 'warn');
                    return;
                }
                // ##################################################################
                // # START: Logik för att konvertera kvartspriser till timpriser    #
                // ##################################################################
                const hourlyPriceList = [];
                const hourOffset = {};
                const groupedByHour = quarterlyPriceList.reduce((acc, price) => {
                    const hour = price.startsAt.substring(0, 13); // "2025-09-30T10"
                    if (!acc[hour]) {
                        acc[hour] = [];
                        hourOffset[hour] = utcOffsetOf(price.startsAt);
                    }
                    acc[hour].push(price.total);
                    return acc;
                }, {});

                for (const hour in groupedByHour) {
                    const pricesInHour = groupedByHour[hour];
                    const averagePrice = pricesInHour.reduce((sum, p) => sum + p, 0) / pricesInHour.length;
                    hourlyPriceList.push({
                        startsAt: `${hour}:00:00.000${hourOffset[hour] || '+00:00'}`,
                        total: averagePrice
                    });
                }
                nibe.log(`Hämtade ${quarterlyPriceList.length} kvartspunkter och konverterade till ${hourlyPriceList.length} stabila timpunkter.`, 'price', 'debug');
                const fullPriceList = hourlyPriceList;
                // ##################################################################
                // # SLUT PÅ KONVERTERING                                           #
                // ##################################################################
            

                 nibe.log(`Hämtade ${fullPriceList.length} kvartspunkter för analys.`, 'price', 'debug');


                const now = new Date();
                now.setMinutes(0, 0, 0);
                const futurePriceList = fullPriceList.filter(p => p && p.startsAt && (new Date(p.startsAt) >= now));
                if (futurePriceList.length === 0) {
                    nibe.log('Ingen framtida prisdata tillgänglig.', 'price', 'warn');
                    return;
                }
                const currentHour = futurePriceList[0]; 
                const currentHourDate = currentHour.startsAt;

                const priceDataForAlgo = fullPriceList.map(p => ({
                    value: p.total * 100, // ÖREN
                    ts: new Date(p.startsAt).getTime(),
                    date: p.startsAt
                }));

                const algoOptions = {
                    timeWindow: config.price.time,
                    minSpread: config.price.min_spread
                };



                const optimalTrades = optimizeElectricityTrading(priceDataForAlgo, algoOptions);

                // 🔥 NEUE LOGIK: Tagesbasierte Median-Level-Berechnung
                const { levelsToday, levelsTomorrow } =
                    generateDailyMedianLevels(optimalTrades, priceDataForAlgo);

                // Jetzt bestimmen wir, ob die aktuelle Stunde heute oder morgen ist
                const ts = new Date(currentHour.startsAt).getTime();
                const { todayStart, tomorrowStart, afterTomorrowStart } = getDayBoundaries();

                let levelSets;
                if (ts >= todayStart && ts < tomorrowStart) {
                    levelSets = levelsToday;
                } else {
                    levelSets = levelsTomorrow;
                }

                // Ebene der aktuellen Stunde bestimmen
                let currentLevel = "NORMAL";
                if (levelSets.veryCheap.has(currentHour.startsAt)) currentLevel = "VERY_CHEAP";
                else if (levelSets.cheap.has(currentHour.startsAt)) currentLevel = "CHEAP";
                else if (levelSets.veryExpensive.has(currentHour.startsAt)) currentLevel = "VERY_EXPENSIVE";
                else if (levelSets.expensive.has(currentHour.startsAt)) currentLevel = "EXPENSIVE";

                // 🔥 heat-Objekt generieren, basierend auf den getrennten Median-Leveln
                const heat = {
                    level: currentLevel,
                    current: currentHour.total * 100,
                    prices: fullPriceList.map(p => {
                        const date = p.startsAt;

                        let hourLevel = "NORMAL";
                        if (levelsToday.veryCheap.has(date) || levelsTomorrow.veryCheap.has(date)) hourLevel = "VERY_CHEAP";
                        else if (levelsToday.cheap.has(date) || levelsTomorrow.cheap.has(date)) hourLevel = "CHEAP";
                        else if (levelsToday.veryExpensive.has(date) || levelsTomorrow.veryExpensive.has(date)) hourLevel = "VERY_EXPENSIVE";
                        else if (levelsToday.expensive.has(date) || levelsTomorrow.expensive.has(date)) hourLevel = "EXPENSIVE";

                        return { value: p.total * 100, level: hourLevel, ts: new Date(p.startsAt).getTime() };
                    })
                };

                // 1️⃣ Definiere Level-Scores
                const levelScore = {
                    VERY_CHEAP: +2,
                    CHEAP: +1,
                    NORMAL: 0,
                    EXPENSIVE: -1,
                    VERY_EXPENSIVE: -2
                };

                // 2️⃣ Berechne die Summe über 24h
                const totalScore = heat.prices.reduce((sum, p) => sum + levelScore[p.level], 0);

                // 3️⃣ Logge das Ergebnis
                nibe.log(`24h-balans av prisnivåer = ${totalScore}`, 'price', 'info');

                const hw = { ...heat };
                data.priceai = { heat, hw };
                data.price_current = {
                    data: Number((heat.current).toFixed(2)),
                    raw_data: Number((heat.current).toFixed(2)),
                    info: "Current electrical price",
                    titel: "Electric price",
                    register: "electric_price",
                    unit: "Cent",
                    icon_name: "fa-flash"
                };
                data.heat_price_level = { data: heat.level, raw_data: heat.level };
                data.hw_price_level = { data: hw.level, raw_data: hw.level };
                
                nibe.log(`Lokal AI analys klar. Nivå: ${heat.level}, Pris: ${data.price_current.data} öre`, 'price', 'debug');
                
                var prio_add_enable = await getNibeData(hP['prio_add_enable']).catch(() => {});
                
                if(prio_add_enable!==undefined) {
                    if(config.price.prio_enable===true) {
                        if(config.price.prio_cop===undefined) config.price.prio_cop = 3;
                        if(config.price.prio_cost===undefined) config.price.prio_cost = 1;
                        if(config.price.prio_tax===undefined) config.price.prio_tax = 45;
                        if(config.price.prio_transfer===undefined) config.price.prio_transfer = 25;
                        nibe.setConfig(config); // Save defaults if they were missing

                        nibe.log(`Prioriterad tillsats är aktiverad som elprisreglering`,'price','debug');
                        let price = data.price_current.raw_data;
                        let fee = config.price.prio_tax + config.price.prio_transfer;
                        let cop = config.price.prio_cop;
                        let cost = config.price.prio_cost;
                        
                        // Jämför kostnad för 1 kWh värme från pumpen vs. alternativet
                        // (price + fee) / cop  vs  cost * 100
                        if((price + fee) > (cost * 100 * cop)) { 
                            if(prio_add_enable.raw_data===0) {
                                nibe.log(`Värmepumpen är dyrare att köra än prioriterad tillsats. Slår på tillsats.`, 'price', 'debug');
                                nibe.setData(hP['prio_add_enable'],1);
                            }
                        } else {
                            if(prio_add_enable.raw_data===1) {
                                nibe.log(`Värmepumpen är billigare att köra än prioriterad tillsats. Slår av tillsats.`, 'price', 'debug');
                                nibe.setData(hP['prio_add_enable'],0);
                            }
                        }
                    }
                }
                
                if(prio_add_enable===undefined || prio_add_enable.raw_data===0) {
                    priceAdjustCurve(data);
                    adjustPool(data,data.system)
                    .then(pool => {
                        if(pool!==undefined) nibeData.emit('pluginPriceGraphPool',priceBuildPoolGraph(heat,data.system));
                    })
                    .catch(console.log);
                }
                
                nibeData.emit('pluginPrice',data);
                nibeData.emit('pluginPriceGraph',priceaiBuildGraph(heat,hw,data,prio_add_enable));

            } catch(err) {
                nibe.log(`Fel i Lokal AI-styrning: ${err}`, 'price', 'error');
                console.log(err);
            }       
    
        } else if(config.price.source=="nibe") {
            nibe.log(`Källan är Nibe`,'price','debug');
            data.price_level = await getNibeData(hP['price_level']).catch(console.log);
            data.price_enable = await getNibeData(hP['price_enable']).catch(console.log);
            priceAdjustCurve(data)
            data.price_current = await getNibeData(hP['price_current']).catch(console.log);
            nibeData.emit('pluginPriceGraph',nibeBuildGraph(data,data.system));
            nibeData.emit('pluginPrice',data);
        } else if(config.price.source=="priceai") {
            nibe.log(`Källan är Lokal AI (via elprisetjustnu.se)`,'price','debug');
            
            try {
                const area = config.price.area || 'SE3';

                // Steg 1: Hämta data från elprisetjustnu.se för idag och imorgon
                const today = new Date();
                const tomorrow = new Date(today);
                tomorrow.setDate(tomorrow.getDate() + 1);

                const todayYear = today.getFullYear();
                const todayMonthDay = localMonthDay(today); // "10-07"
                const tomorrowYear = tomorrow.getFullYear();
                const tomorrowMonthDay = localMonthDay(tomorrow);

                const optionsToday = {
                    hostname: 'www.elprisetjustnu.se',
                    port: 443,
                    path: `/api/v1/prices/${todayYear}/${todayMonthDay}_${area}.json`, 
                    method: 'GET'
                };
                const optionsTomorrow = {
                    hostname: 'www.elprisetjustnu.se',
                    port: 443,
                    path: `/api/v1/prices/${tomorrowYear}/${tomorrowMonthDay}_${area}.json`,
                    method: 'GET'
                };

                const [todayResult, tomorrowResult] = await Promise.all([
                    getCloudData(optionsToday, "{}").catch(e => {
                        nibe.log(`Kunde inte hämta priser för idag från elprisetjustnu.se`, 'price', 'warn');
                        return [];
                    }),
                    getCloudData(optionsTomorrow, "{}").catch(e => {
                        nibe.log(`Kunde inte hämta priser för imorgon (detta är normalt före kl 14).`, 'price', 'debug');
                        return [];
                    })
                ]);
                
                const rawPriceList = [].concat(todayResult || [], tomorrowResult || []);
                
                if (rawPriceList.length === 0) { 
                    nibe.log('Ingen prisdata kunde hämtas från elprisetjustnu.se.', 'price', 'error');
                    return; 
                }

                // Steg 2: Medelvärdesbilda kvartspriser till timpriser
                const hourlyPriceList = [];
                const hourOffset = {};
                const groupedByHour = rawPriceList.reduce((acc, price) => {
                    const hour = price.time_start.substring(0, 13); 
                    if (!acc[hour]) {
                        acc[hour] = [];
                        hourOffset[hour] = utcOffsetOf(price.time_start);
                    }
                    acc[hour].push(price.SEK_per_kWh);
                    return acc;
                }, {});

                for (const hour in groupedByHour) {
                    const pricesInHour = groupedByHour[hour];
                    const averagePrice = pricesInHour.reduce((sum, p) => sum + p, 0) / pricesInHour.length;
                    hourlyPriceList.push({
                        startsAt: `${hour}:00:00.000${hourOffset[hour] || '+00:00'}`,
                        total: averagePrice
                    });
                }
                nibe.log(`Hämtade ${rawPriceList.length} kvartspunkter och konverterade till ${hourlyPriceList.length} stabila timpunkter.`, 'price', 'debug');
                const fullPriceList = hourlyPriceList;
                            
                const now = new Date();
                now.setMinutes(0, 0, 0);
                const futurePriceList = fullPriceList.filter(p => p && p.startsAt && (new Date(p.startsAt) >= now));
                if (futurePriceList.length === 0) {
                    nibe.log('Ingen framtida prisdata tillgänglig.', 'price', 'warn');
                    return;
                }
                const currentHour = futurePriceList[0]; 
                const currentHourDate = currentHour.startsAt;

                const priceDataForAlgo = fullPriceList.map(p => ({
                    value: p.total * 100, // ÖREN
                    ts: new Date(p.startsAt).getTime(),
                    date: p.startsAt
                }));

                const algoOptions = {
                    timeWindow: config.price.time,
                    minSpread: config.price.min_spread
                };
                const optimalTrades = optimizeElectricityTrading(priceDataForAlgo, algoOptions);
                
                let currentLevel = 'NORMAL';
                let veryCheapHours, cheapHours, expensiveHours, veryExpensiveHours;
                
                if (optimalTrades.buy.length > 0) {
                    const buyPrices = optimalTrades.buy.sort((a, b) => a.value - b.value);
                    const sellPrices = optimalTrades.sell.sort((a, b) => a.value - b.value);
                    const buyMedianIndex = Math.floor(buyPrices.length / 2);
                    const sellMedianIndex = Math.floor(sellPrices.length / 2);

                    veryCheapHours = new Set(buyPrices.slice(0, buyMedianIndex).map(p => p.date));
                    cheapHours = new Set(buyPrices.slice(buyMedianIndex).map(p => p.date));
                    expensiveHours = new Set(sellPrices.slice(0, sellMedianIndex).map(p => p.date));
                    veryExpensiveHours = new Set(sellPrices.slice(sellMedianIndex).map(p => p.date));
                    
                    if (veryCheapHours.has(currentHourDate)) currentLevel = 'VERY_CHEAP';
                    else if (cheapHours.has(currentHourDate)) currentLevel = 'CHEAP';
                    else if (veryExpensiveHours.has(currentHourDate)) currentLevel = 'VERY_EXPENSIVE';
                    else if (expensiveHours.has(currentHourDate)) currentLevel = 'EXPENSIVE';
                }

                const heat = {
                    level: currentLevel,
                    current: currentHour.total * 100,
                    prices: fullPriceList.map(p => {
                        const date = p.startsAt;
                        let hourLevel = 'NORMAL';
                        if (veryCheapHours && veryCheapHours.has(date)) hourLevel = 'VERY_CHEAP';
                        else if (cheapHours && cheapHours.has(date)) hourLevel = 'CHEAP';
                        else if (veryExpensiveHours && veryExpensiveHours.has(date)) hourLevel = 'VERY_EXPENSIVE';
                        else if (expensiveHours && expensiveHours.has(date)) hourLevel = 'EXPENSIVE';
                        return { value: p.total * 100, level: hourLevel, ts: new Date(p.startsAt).getTime() };
                    })
                };
                
                const hw = { ...heat };
                data.priceai = { heat, hw };
                data.price_current = {
                    data: Number((heat.current).toFixed(2)),
                    raw_data: Number((heat.current).toFixed(2)),
                    info: "Current electrical price",
                    titel: "Electric price",
                    register: "electric_price",
                    unit: "öre",
                    icon_name: "fa-flash"
                };
                data.heat_price_level = { data: heat.level, raw_data: heat.level };
                data.hw_price_level = { data: hw.level, raw_data: hw.level };
                
                nibe.log(`Lokal analys klar. Nivå: ${heat.level}, Pris: ${data.price_current.data} öre`, 'price', 'debug');
                
                var prio_add_enable = await getNibeData(hP['prio_add_enable']).catch(() => {});
                
                if(prio_add_enable!==undefined) {
                    if(config.price.prio_enable===true) {
                        if(config.price.prio_cop===undefined) config.price.prio_cop = 3;
                        if(config.price.prio_cost===undefined) config.price.prio_cost = 1;
                        if(config.price.prio_tax===undefined) config.price.prio_tax = 45;
                        if(config.price.prio_transfer===undefined) config.price.prio_transfer = 25;
                        nibe.setConfig(config);

                        nibe.log(`Prioriterad tillsats är aktiverad som elprisreglering`,'price','debug');
                        let price = data.price_current.raw_data;
                        let fee = config.price.prio_tax + config.price.prio_transfer;
                        let cop = config.price.prio_cop;
                        let cost = config.price.prio_cost;
                        
                        if((price + fee) > (cost * 100 * cop)) { 
                            if(prio_add_enable.raw_data===0) {
                                nibe.log(`Värmepumpen är dyrare att köra än prioriterad tillsats. Slår på tillsats.`, 'price', 'debug');
                                nibe.setData(hP['prio_add_enable'],1);
                            }
                        } else {
                            if(prio_add_enable.raw_data===1) {
                                nibe.log(`Värmepumpen är billigare att köra än prioriterad tillsats. Slår av tillsats.`, 'price', 'debug');
                                nibe.setData(hP['prio_add_enable'],0);
                            }
                        }
                    }
                }
                
                if(prio_add_enable===undefined || prio_add_enable.raw_data===0) {
                    priceAdjustCurve(data);
                    adjustPool(data,data.system)
                    .then(pool => {
                        if(pool!==undefined) nibeData.emit('pluginPriceGraphPool',priceBuildPoolGraph(heat,data.system));
                    })
                    .catch(console.log);
                }
                
                nibeData.emit('pluginPrice',data);
                nibeData.emit('pluginPriceGraph',priceaiBuildGraph(heat,hw,data,prio_add_enable));

            } catch (err) {
                nibe.log(`Fel vid hämtning/analys från elprisetjustnu.se: ${err}`, 'price', 'error');
                console.log(err);
            }
        }
    }
}

    const sendError = (from,message) => {
        let data = {from:from,message:message};
        nibeData.emit('fault',data);
    };
    const adjustPool = (dataIn,system) => {
        const promise = new Promise((resolve,reject) => {
            try {
                var data = Object.assign({}, dataIn);
                let config = nibe.getConfig();
                if(config.price===undefined) {
                    config.price = {}
                    nibe.setConfig(config);
                }
                if(config.price.VERY_CHEAP_POOL_HEAT===undefined) {
                    config.price.pool_enable_s1 = false
                    config.price.VERY_CHEAP_POOL_HEAT = 0
                    config.price.CHEAP_POOL_HEAT = 0
                    config.price.NORMAL_START_POOL_HEAT = 28
                    config.price.NORMAL_STOP_POOL_HEAT = 32
                    config.price.EXPENSIVE_POOL_HEAT = 0
                    config.price.VERY_EXPENSIVE_POOL_HEAT = 0
                    config.price.VERY_CHEAP_POOL_CPR = 0
                    config.price.CHEAP_POOL_CPR = 0
                    config.price.NORMAL_START_POOL_CPR = 0
                    config.price.NORMAL_STOP_POOL_CPR = 0
                    config.price.EXPENSIVE_POOL_CPR = 0
                    config.price.VERY_EXPENSIVE_POOL_CPR = 0
                    nibe.setConfig(config);
                }
                if(config.price.pool_enable_s1===true) {
                    const poolTemp = getNibeData(hP['pool_temp_'+system]).catch(console.log)
                    const poolStart = getNibeData(hP['pool_start_temp_'+system]).catch(console.log)
                    const poolStop = getNibeData(hP['pool_stop_temp_'+system]).catch(console.log)
                    const poolCpr = getNibeData(hP['pool_cpr_'+system]).catch(console.log)
                    if(config.price.pool_max_temp===undefined || isNaN(config.price.pool_max_temp)) config.price.pool_max_temp = 100
                    Promise.all([poolTemp, poolStart, poolStop, poolCpr]).then((values) => {
                        let level = data.price_level.data;
                        if(config.price[`${level}_POOL_HEAT`]!==undefined) {
                            if(level=="NORMAL") {
                                nibe.setData(hP['pool_start_temp_'+system],config.price.NORMAL_START_POOL_HEAT)
                                nibe.setData(hP['pool_stop_temp_'+system],config.price.NORMAL_STOP_POOL_HEAT)
                            } else {
                                var adjust = config.price[`${level}_POOL_HEAT`]
                                var start = config.price.NORMAL_START_POOL_HEAT
                                var stop = config.price.NORMAL_STOP_POOL_HEAT
                                nibe.setData(hP['pool_start_temp_'+system],Math.min(start+adjust,config.price.pool_max_temp))
                                nibe.setData(hP['pool_stop_temp_'+system],Math.min(stop+adjust,config.price.pool_max_temp))
                            }
                            
                            resolve(values)
                        } else {
                            resolve()
                        }
                        
                    }).catch((err) => {
                        sendError('Elprisreglering Poolstyrning',`Kunde inte hämta data, har värmepumpen stöd för pool?`);
                    });
                }
            } catch(err) {
                reject(err)
            }
        });
        return promise;
    }
    const getCloudData = (options,request) => {
        const promise = new Promise((resolve,reject) => {
        let config = nibe.getConfig();
        if(config.price===undefined) {
            config.price = {};
            nibe.setConfig(config);
        }
        if(config.price.hw_speed===undefined) {
            config.price.hw_speed = 20;
            nibe.setConfig(config);
        }
        var ts = new Date()
        var hour = ts.getHours()
        var req = JSON.parse(request)
        if(req.name=="heat") {
                get(options,request).then(async (data) => {
                    resolve(data)
                }).catch(async (err) => {
                    reject(err)
                })
        } else if(req.name=="hw") {
                try {
                    const bt6 = getNibeData(hP['bt6']).catch(console.log);
                    const bt7 = getNibeData(hP['bt7']).catch(console.log);
                    const hwStartTemp = getNibeData(hP['hw_start_0']).catch(console.log);
                    const hwStopTemp = getNibeData(hP['hw_stop_2']).catch(console.log);
                    Promise.all([bt6, bt7, hwStartTemp, hwStopTemp]).then((values) => {
                        
                        
                        request = JSON.parse(request)
                        request.battery = {
                            capacity:values[3].data,
                            value:values[0].data,
                            zero:values[2].data,
                            effect:config.price.hw_speed,
                            hw:values[1].data
                        }
                        request = JSON.stringify(request)
                        get(options,request).then(async (data) => {
                            resolve(data)
                        }).catch(async (err) => {
                            reject(err)
                        })
                    })
                } catch(err) {
                    console.log('Was not able to get values for hw optimization from the cloud')
                    get(options,request).then(async (data) => {
                        resolve(data)
                    }).catch(async (err) => {
                        reject(err)
                    })
                }
        } else {
            get(options,request).then(async (data) => {
                resolve(data)
            }).catch(async (err) => {
                reject(err)
            })
        }
        async function get(options,request) {
            const promise = new Promise((resolve,reject) => {
                let data = "";
                const req = https.request(options, (res) => {
                
                res.on('data', (d) => {
                        data += d;
                    
                })
                res.on('end', () => {
                    if(res.statusCode===200) {
                        try {
                            data = JSON.parse(data)
                            
                            nibe.log(`Data hämtad via http`,'price','debug');
                            resolve(data)
                        } catch {
                            sendError('Elprisreglering Cloud',`Kunde inte hantera JSON data`);
                            // NY, FÖRBÄTTRAD LOGGNING: Skriver ut det råa svaret
                            nibe.log(`Något blev fel vid JSON konvertering. Servern svarade: ${data}`, 'price', 'error');
                                
                            //nibe.log(`Något blev fel vid JSON konvertering`,'price','debug');
                            reject('No JSON response')
                        }
                    } else {
                        sendError('Cloud',`Ej kontakt med servern`);
                        reject(res.statusMessage)
                    }
                    
                });
                })
                
                req.on('error', (error) => {
                sendError('Cloud',`Ej kontakt med servern`);
                reject(error)
                })
                
                req.write(request)
                req.end()
                });
            return promise;
        }
        
        });
        return promise;
    }
    
// "+01:00", "+02:00" or "Z" at the end of an ISO time; "+00:00" when there is none.
function utcOffsetOf(iso) {
    const m = String(iso || '').match(/([+-]\d{2}:\d{2}|Z)$/);
    if (!m) return '+00:00';
    return m[1] === 'Z' ? '+00:00' : m[1];
}
// "MM-DD" of a date in local time.
function localMonthDay(date) {
    return String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
}
function scale (number, inMin, inMax, outMin, outMax) {
    return (number - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}

const lockFreq = (options) => {
    const promise = new Promise((resolve,reject) => {
    let config = nibe.getConfig();
    if(config.price===undefined) {
        config.price = {};
        nibe.setConfig(config);
    }
    if(config.system.pump!="F370" && config.system.pump!="F470" && config.system.pump!="F1145" && config.system.pump!="F1245") {
        var min_temp = config.price.min_temp
        var max_temp = config.price.max_temp
        var min_freq = config.price.min_freq
        var max_freq = config.price.max_freq
        // Fixed parts of the cut-off bands (band 1: <frequency>..band1_max, band 2: band2_min..band2_max).
        const band1Max = Number(config.price.lock_band1_max) || 75;
        const band2Min = Number(config.price.lock_band2_min) || 76;
        const band2Max = Number(config.price.lock_band2_max) || 90;
        const lowest = Number(config.price.lock_freq_lowest) || 25;
        const highest = Number(config.price.lock_freq_highest) || 72;
        Promise.all([
            getNibeData(hP['lock_freq_1_activate']),
            getNibeData(hP['lock_freq_2_activate']),
            getNibeData(hP['lock_freq_1_min']),
            getNibeData(hP['lock_freq_1_max']),
            getNibeData(hP['lock_freq_2_min']),
            getNibeData(hP['lock_freq_2_max']),
            getNibeData(hP['outside'])
        ]).then(async (values) => {
            const [lock_freq_1, lock_freq_2, lock_freq_1_min, lock_freq_1_max, lock_freq_2_min, lock_freq_2_max, outside] = values;
            var frequency = scale(Number(outside.data.toFixed(0)), min_temp, max_temp, max_freq, min_freq)
            if(frequency!==undefined && frequency!==null && !isNaN(frequency)) {
                frequency = Number(frequency.toFixed(0))
                if(frequency<lowest) frequency = lowest
                if(frequency>highest) frequency = highest
                nibe.log(`Max frekvens som ska köras vid denna utomhustemperatur: ${frequency} hz`,'price','debug');
            } else {
                frequency = lowest
                nibe.log(`Max frekvens som ska köras vid denna utomhustemperatur: Ställer in standard ${frequency} hz`,'price','debug');
            }
            if(frequency > lock_freq_1_min.data) {
                if(options.heat < 0) {
                    nibe.setData(hP['lock_freq_1_min'],frequency,(err,result) => {
                        if(!err) {
                            // Re-activate band 1 so that the pump takes over the new start frequency.
                            nibe.setData(hP['lock_freq_1_activate'],"0",(err,result) => {
                                if(!err) nibe.setData(hP['lock_freq_1_activate'],"1")
                            });
                        }
                    });
                }
            } else if(frequency < lock_freq_1_min.data) {
                nibe.setData(hP['lock_freq_1_min'],frequency);
            }
            // Only write when the pump holds another value (each write goes to the pump's memory).
            if(lock_freq_1_max.data!==band1Max) nibe.setData(hP['lock_freq_1_max'],String(band1Max));
            if(lock_freq_2_min.data!==band2Min) nibe.setData(hP['lock_freq_2_min'],String(band2Min));
            if(lock_freq_2_max.data!==band2Max) nibe.setData(hP['lock_freq_2_max'],String(band2Max));
            if(options.heat < 0) {
                // Aktivera spärrband
                if(lock_freq_1.data!==1) nibe.setData(hP['lock_freq_1_activate'],"1");
                if(lock_freq_2.data!==1) nibe.setData(hP['lock_freq_2_activate'],"1");
                if(config.price.block_add===true) {
                    var dM = await getNibeData(hP['dM']).catch(console.log)
                    var dMaddstart = await getNibeData(hP['dMaddstart']).catch(console.log)
                    let addStart;
                    if(dMaddstart!==undefined) {
                        addStart = dMaddstart.data;
                    } else {
                        var dMadd = await getNibeData(hP['dMadd']).catch(console.log);
                        var dMstart = await getNibeData(hP['dMstart']).catch(console.log);
                        if(dMadd!==undefined && dMstart!==undefined) addStart = dMstart.data-dMadd.data;
                    }
                    if(dM!==undefined && addStart!==undefined && dM.data < (addStart+50)) {
                        nibe.setData(hP['dM'],(addStart+100));
                        nibe.log(`Förhindrar gradminuter från att starta tillsats`,'price','debug');
                    }
                }
                resolve(frequency)
            } else {
                // Avaktivera spärrband
                if(lock_freq_1.data!==0) nibe.setData(hP['lock_freq_1_activate'],"0");
                if(lock_freq_2.data!==0) nibe.setData(hP['lock_freq_2_activate'],"0");
                resolve(null)
            }
        }).catch(err => {
            console.log(err)
            reject(JSON.stringify(err,null,2))
        })
    } else {
        reject(`This model does not support slowing the frequency down.`)
    }
    
    });
    return promise;
}

const blockAdditive = (options) => {
    const promise = new Promise(async (resolve,reject) => {
    let config = nibe.getConfig();
    if(config.price===undefined) {
        config.price = {};
        nibe.setConfig(config);
    }
    if(config.system.pump!=="F370" && config.system.pump!=="F470") {
        if(options.heat < 0) {
            if(data.dM===undefined) {
                data.dM = await getNibeData(hP['dM']).catch(console.log);
            }
            getNibeData(hP['dMaddstart']).then(dMaddstart => {
                if(data.dM.data<data.dMstart.data+(-100)) {
                    nibe.setData(hP['dM'],(data.dMstart.data/2));
                    nibe.log(`Återställer gradminuter`,'price','debug');
                } else {
                    if(data.dM.data < (dMaddstart.data+50)) {
                        nibe.setData(hP['dM'],(dMaddstart.data+100));
                        nibe.log(`Förhindrar gradminuter från att starta tillsats`,'price','debug');
                    }
                }
            })
            .catch(async (err) => {
                data.dMadd = await getNibeData(hP['dMadd']).catch(console.log);
                let dMaddstart = data.dMstart.data-data.dMadd.data
                if(data.dM.data<data.dMstart.data+(-100)) {
                    nibe.setData(hP['dM'],(data.dMstart.data/2));
                    nibe.log(`Återställer gradminuter`,'price','debug');
                } else {
                    if(data.dM.data < (dMaddstart.data+50)) {
                        nibe.setData(hP['dM'],(dMaddstart.data+100));
                        nibe.log(`Förhindrar gradminuter från att starta tillsats`,'price','debug');
                    }
                }
            })
            
        }
    }
    
    });
    return promise;
}
    let hwSavedTemp = [];
    let hwTargetValue;
    async function hotwaterPlugin() {
        let time = Date.now();
        let hwTriggerTemp;
        let config = nibe.getConfig();
        if(config.hotwater===undefined) {
            config.hotwater = {};
            nibe.setConfig(config);
        }
        let hwON;
        let bt6;
        let bt7;
        let hwMode;
        let hwStartTemp;
        let hwStopTemp;
        let data = {};
        if(config.hotwater.enable_autoluxury===true || config.hotwater.enable_hw_priority===true) {      
            hwON = await getNibeData(hP['startHW']).catch(console.log);
            bt6 = await getNibeData(hP['bt6']).catch(console.log);
            bt7 = await getNibeData(hP['bt7']).catch(console.log);
            hwMode = await getNibeData(hP['hw_mode']).catch(console.log);
            hwStopTemp = await getNibeData(hP['hw_stop_'+hwMode.raw_data]).catch(console.log);
            data.bt6 = bt6;
            data.bt7 = bt7;
            data.hwMode = hwMode;
            hwStopTemp.data = hwStopTemp.data-1;
            data.hwStopTemp = hwStopTemp;
            saveDataGraph('hw_stop_temp',time,hwStopTemp.data,true);
            data.hwON = hwON;
        }
        if(config.hotwater.enable_autoluxury===true) {
            //if(hwON===undefined) {
            //    sendError('Varmvattenreglering',`Virtuell RMU ej aktiverad.`);
            //}
            let difference = Number(config.hotwater.diff);
            let diff_time = Number(config.hotwater.time);
            hwSavedTemp.unshift(bt6.data);
            //console.log(`Saving BT6 value, ${bt6.data} °C`)
            if(hwSavedTemp.length>=diff_time) {
                //console.log(JSON.stringify(hwSavedTemp));
                if(hwSavedTemp.length>diff_time) {
                    hwSavedTemp.splice(diff_time,hwSavedTemp.length);
                }
                hwTriggerTemp = hwSavedTemp.pop()
                hwTriggerTemp = hwTriggerTemp-difference;
            } else {
                //console.log(JSON.stringify(hwSavedTemp));
                hwTriggerTemp = hwSavedTemp[hwSavedTemp.length-1]
                hwTriggerTemp = hwTriggerTemp-difference;
            }
            hwTriggerTemp = Number(hwTriggerTemp.toFixed(2));
            //console.log(bt6.data+"<"+hwTriggerTemp)
            let hw_target_temp;
            if(hwON.raw_data!==4) {
                //if((clock>=config.hotwater.priority_time_start1 && clock<config.hotwater.priority_time_stop1) || clock>=config.hotwater.priority_time_start2) {
                    if(bt6.data<=hwTriggerTemp) {
                        hwTargetValue = hwTriggerTemp+difference-5;
                        hwTargetValue = Number(hwTargetValue.toFixed(2));
                        hw_target_temp = hwTargetValue;
                        //console.log(`Huge hotwater load. BT6 target value: ${hwTargetValue} °C, BT6 actual: ${bt6.data} °C`);
                        nibe.setData(hP['startHW'],4);
                    } else {
                        //console.log('Not huge hotwater load')
                    }
                //}
                
            } else {
                //console.log('Hotwater is already running luxury');
                if(hwTargetValue!==undefined) {
                    //console.log(`BT6 target value: ${hwTargetValue} °C, BT6 actual: ${bt6.data} °C`);
                    if(bt6.data>=hwTargetValue || bt6.data>=hwStopTemp.data) {
                        //console.log(`BT6 target (${hwTargetValue} °C) reached, BT6 actual: ${bt6.data} °C`);
                        hwTargetValue = undefined;
                        nibe.setData(hP['startHW'],0);
                    } else {
                        //console.log('Target temperature not reached yet.')
                    }
                }
            }
            if(hwTargetValue===undefined) {
                hw_target_temp = bt6.data;
            }
            data.hwTriggerTemp = hwTriggerTemp;
            data.hwTargetValue = hw_target_temp;

            saveDataGraph('hw_trigger_temp',time,hwTriggerTemp,true);
            saveDataGraph('hw_target_temp',time,hw_target_temp,true);
            nibeData.emit('pluginHotwaterAutoLuxury',data);
        }
        if(config.hotwater.enable_hw_priority===true) {
            hwStartTemp = await getNibeData(hP['hw_start_'+hwMode.data]).catch(console.log);
            hwStartTemp.timestamp = time;
            if(hwON.raw_data!==4) {
                if(bt7.data<=hwStartTemp.data) {
                    //console.log(`Start HW priority. BT7 target value: ${hwStopTemp.data} °C, BT7 actual: ${bt7.data} °C`);
                    nibe.setData(hP['startHW'],4);
                } else {
                    //console.log('Not starting HW priority')
                }
            } else {
                //console.log('Hotwater is already running luxury');
                    //console.log(`BT7 target value: ${hwStopTemp.data} °C, BT7 actual: ${bt7.data} °C`);
                    if(bt7.data>=hwStopTemp.data && hwTargetValue===undefined) {
                        //console.log(`BT7 target (${hwStopTemp.data} °C) reached, BT7 actual: ${bt7.data} °C`);
                        nibe.setData(hP['startHW'],0);
                    } else {
                        //console.log('Target temperature not reached yet.')
                    }
            }
            data.hwStartTemp = hwStartTemp;
            saveDataGraph('hw_start_temp',time,hwStartTemp.data,true);
            nibeData.emit('pluginHotwaterPriority',data);
        }
        
    }
let fan_mode;
let fan_mode_saved;
let flow_set;
let flow_saved;
let fan_saved;
let fan_filter_normal_eff;
let fan_filter_low_eff;
let filter_eff;
let dMboost = false;
let co2boost = false;
let isRunFanExecuting = false;

async function runFan() {
    if (isRunFanExecuting) {
        nibe.log('runFan körs redan, avvaktar denna körning.', 'fan', 'debug');
        return;
    }
    isRunFanExecuting = true;
    nibe.log('Kör runFan()', 'fan', 'debug');

    try {
        let config = nibe.getConfig();
        var data = {};
        var timeNow = Date.now();
        if(config.fan===undefined) { config.fan = {}; nibe.setConfig(config); }
        if(config.fan.enable!==true) {
            return;
        }

        // Steg 1: Hämta grundläggande data (återgår till steg-för-steg-metoden)
        data.cpr_set = await getNibeData(hP['cpr_set']).catch(console.log);
        data.temp_fan_speed = await getNibeData(hP['fan_mode']).catch(console.log);
        data.fan_speed = await getNibeData(hP['fan_speed']).catch(console.log);
        data.bs1_flow = await getNibeData(hP['bs1_flow']).catch(console.log);
        data.alarm = await getNibeData(hP['alarm']).catch(console.log);
        data.evaporator = await getNibeData(hP['evaporator']).catch(console.log);

        if ([data.cpr_set, data.temp_fan_speed, data.fan_speed, data.bs1_flow, data.alarm, data.evaporator].some(val => val === undefined)) {
            nibe.log('Väntar på all startdata från värmepumpen...', 'fan', 'debug');
            return;
        }

        nibe.log(`[DEBUG Fan Input] Indata: cpr_set=${data.cpr_set.raw_data}Hz, bs1_flow=${data.bs1_flow.raw_data}m3/h, fan_speed=${data.fan_speed.raw_data}%, temp_force=${data.temp_fan_speed.raw_data}`, 'fan', 'debug');
        
        // Steg 2: Bestäm börvärde (flow_set)
        let current_mode = "normal";
        let flow_set = config.fan.speed_normal;
        nibe.log(`Grundinställning: Normalt luftflöde (${flow_set} m3/h)`, 'fan', 'debug');

        if (config.fan.enable_low === true && data.cpr_set.raw_data > 0 && data.cpr_set.raw_data < config.fan.low_cpr_freq) {
            current_mode = "low";
            flow_set = config.fan.speed_low;
            nibe.log(`Kompressorn körs på låg frekvens (${data.cpr_set.raw_data} Hz). Aktiverar sänkt luftflöde: ${flow_set} m3/h`, 'fan', 'debug');
        }

        if (config.fan.enable_dm_boost === true && config.system.pump !== "F370" && config.system.pump !== "F470") {
            data.dM = await getNibeData(hP['dM']).catch(console.log);
            data.dMstart = await getNibeData(hP['dMstart']).catch(console.log);
            data.dMaddstart = await getNibeData(hP['dMaddstart']).catch(console.log);

            if(data.dM && data.dMstart && data.dMaddstart) {
                let boost_threshold = data.dMaddstart.data + (config.fan.dm_boost_start || 300);
                if (data.dM.data < boost_threshold) {
                    current_mode = "dm_boost";
                    flow_set = config.fan.dm_boost_value;
                    nibe.log(`Gradminuter (${data.dM.data}) under boostgräns (${boost_threshold}). Aktiverar boost-flöde: ${flow_set} m3/h`, 'fan', 'debug');
                }
            }
        }
        
        nibe.log(`[DEBUG Fan Logic] Slutgiltigt börvärde (flow_set) bestämt till: ${flow_set} m3/h`, 'fan', 'debug');

        // Steg 3: Utför reglering
        nibe.log(`[DEBUG Fan Villkor] Kontrollerar villkor för reglering: Avfrostning (alarm!=183): ${data.alarm.raw_data !== 183}, Förångare (>0): ${data.evaporator.raw_data > 0}, Tillfällig forcering (==0): ${data.temp_fan_speed.raw_data === 0}`, 'fan', 'debug');
        
        if((data.alarm.raw_data !== 183 && data.evaporator.raw_data > 0 && data.temp_fan_speed.raw_data === 0)) {
            if(flow_set === undefined) {
                nibe.log(`Inget börvärde kunde bestämmas, avvaktar...`,'fan','warn');
                return;
            }

            // Originalets regleringslogik
            if(data.bs1_flow.raw_data > (flow_set + 20)) {
                if(data.fan_speed.raw_data - 5 > 10) nibe.setData(hP.fan_speed, (data.fan_speed.raw_data - 5));
                else if(data.fan_speed.raw_data > 10) nibe.setData(hP.fan_speed, (data.fan_speed.raw_data - 1));
            } else if(data.bs1_flow.raw_data > (flow_set + 10)) {
                if(data.fan_speed.raw_data > 0) nibe.setData(hP.fan_speed, (data.fan_speed.raw_data - 1));
            } else if(data.bs1_flow.raw_data < (flow_set - 20)) {
                if(data.fan_speed.raw_data + 5 < 100) nibe.setData(hP.fan_speed, (data.fan_speed.raw_data + 5));
                else if(data.fan_speed.raw_data < 100) nibe.setData(hP.fan_speed, (data.fan_speed.raw_data + 1));
            } else if(data.bs1_flow.raw_data < (flow_set - 10)) {
                if(data.fan_speed.raw_data < 100) nibe.setData(hP.fan_speed, (data.fan_speed.raw_data + 1));
            } else {
                 nibe.log(`Luftflöde stabilt (${data.bs1_flow.raw_data} m3/h)`,'fan','debug');
                 if (config.fan.enable_filter === true) {
                    if (current_mode == "low") {
                        if (config.fan.filter_value_low === -1) {
                            config.fan.filter_value_low = data.fan_speed.raw_data;
                            nibe.setConfig(config);
                        } else if (config.fan.filter_value_low > 0) {
                            fan_filter_low_eff = Number(((config.fan.filter_value_low / data.fan_speed.raw_data) * 100).toFixed(0));
                        }
                    } else if (current_mode == "normal") {
                        if (config.fan.filter_value_normal === -1) {
                            config.fan.filter_value_normal = data.fan_speed.raw_data;
                            nibe.setConfig(config);
                        } else if (config.fan.filter_value_normal > 0) {
                            fan_filter_normal_eff = Number(((config.fan.filter_value_normal / data.fan_speed.raw_data) * 100).toFixed(0));
                        }
                    }
                 }
            }
        }

        // Steg 4: Spara och rapportera data
        data.cpr_act = await getNibeData(hP['cpr_act']).catch(console.log);
        saveDataGraph('fan_setpoint',timeNow,flow_set,true);
        if(fan_filter_low_eff!==undefined && fan_filter_normal_eff===undefined) {
            filter_eff = Number((fan_filter_low_eff).toFixed(0));
            if(filter_eff>100) filter_eff = 100;
        } else if(fan_filter_low_eff===undefined && fan_filter_normal_eff!==undefined) {
            filter_eff = Number((fan_filter_normal_eff).toFixed(0));
            if(filter_eff>100) filter_eff = 100;
        } else if(fan_filter_low_eff!==undefined && fan_filter_normal_eff!==undefined) {
            filter_eff = Number(((fan_filter_low_eff+fan_filter_normal_eff)/2).toFixed(0));
            if(filter_eff>100) filter_eff = 100;
        }
        saveDataGraph('filter_eff',timeNow,filter_eff,true);
        data.filter_eff = filter_eff;
        data.setpoint = flow_set;
        nibeData.emit('pluginFan',data);
    } finally {
        isRunFanExecuting = false;
    }
}


async function runRMU(result,array) {
    let config = nibe.getConfig();
    var data = Object.assign({}, result);
    if(config.rmu===undefined) config.rmu = {};
    for( var i = 1; i < 5; i++){
        data.system = "s"+i;
        let inside;
        if(config.rmu['sensor_s'+i]!==undefined && config.rmu['sensor_s'+i]!=="") {
            let ind = array.findIndex(index => index.name == config.rmu['sensor_s'+i]);
            if(ind!==-1) inside = array[ind];
        }
        let register = nibe.getRegister();
        let sensor = register.find(index => index.register == hP['rmu_sensor_s'+i]);
        if(sensor!==undefined && sensor.mode=="R/W") {
            if(inside!==undefined) {
                nibe.setData(hP['rmu_sensor_s'+i],inside.data);
            } else {
                sendError(`RMU40 System ${i}`,`Givare har inga värden, avbryter...`);
                return;
            }
            data.rmuSensor = inside;
            nibeData.emit('pluginRMU',data);
        } else {

        }
    }
}
// Register numbers for the series, with the overrides of the connected model
// (dataregister.json "models", e.g. VVM500) on top.
function loadRegisterMap(conf) {
    if(conf===undefined || conf.connection===undefined) return undefined;
    const all = require('./dataregister.json');
    const base = (conf.connection.series=="sSeries") ? all.sSeries : all.fSeries;
    const pump = (conf.system!==undefined) ? conf.system.pump : undefined;
    const models = all.models || {};
    return Object.assign({}, base, (pump!==undefined && models[pump]!==undefined) ? models[pump] : {});
}
async function getNibeData(register) {
    const promise = new Promise((resolve,reject) => {
    if(savedData[register]===undefined || Date.now()>(savedData[register].timestamp+30000)) {
        nibe.reqData(register).then(atad => {
            let data = Object.assign({}, atad);
            resolve(data);
        }).catch(err => {
            reject(err);
        });
    } else {
        resolve(savedData[register]);
    }
});
return promise;
}
isObject = function(a) {
    return (!!a) && (a.constructor === Object);
};
function saveDataGraph(name,ts,data,save=false) {
    function isValid(data) {
        if(data!==undefined) {
            //First data, saving.
            if(isObject(data)===true) {
                return true;
            } else {
                if(data>-3276) {
                    return true;
                } else {
                    return false;
                    //Invalid first data, not saving.
                }
            }
        } else {
            return false;
        }
    }
    if(savedGraph[name]===undefined) savedGraph[name] = [];
    let lastIndex = savedGraph[name].length-1;
    if(savedGraph[name].length>=2) {
        if(ts>=(savedGraph[name][lastIndex].x+55000)) {
            if(isValid(data)===true) {
                if((Math.abs(savedGraph[name][lastIndex].y-data)>0.1)) {
                    savedGraph[name].push({x:ts,y:data});
                } else {
                    if(savedGraph[name][lastIndex-1].y===data) {
                        savedGraph[name][lastIndex].x = ts;
                    } else {
                        savedGraph[name].push({x:ts,y:data});
                    }
                    
                }
            }
        } else {
            // Check if the timestamp match saved timestamp.
            if(isValid(data)===true) {
                let index = savedGraph[name].findIndex(i => i.x == ts);
                if(index!==-1) {
                    savedGraph[name][index].y = data;
                }
            }
        }
    } else {
        if(isValid(data)===true) savedGraph[name].push({x:ts,y:data});
    }
    if(save===true) {
        savedData[name] = {data:data,raw_data:data,timestamp:ts};
    }
    
}
const gethP  = () => {
    return hP;
}
function getSavedData() {
    return savedData;
}
function getSavedGraph() {
    return savedGraph;
}
function getSystems() {
    return systems;
}
// Diagnostic globals
let defrostTimer = 60000;
let defrost_active_seconds = 0;
let cpr_running;
let runTime;
let defrost_saved;
let savedRunTime = Date.now();

// uptime/downtime logging
async function checkEfficiency(runtimeSeconds, defrostSeconds) {
    const time = Date.now();
    let runtime = Number(runtimeSeconds) || 0;
    let defrost = Number(defrostSeconds) || 0;
    let total = runtime + defrost;
    if (total === 0) total = 1; // Avoid division by zero
    const uptime = Number(((runtime / total) * 100).toFixed(0));
    const downtime = 100 - uptime;

    saveDataGraph('cpr_uptime', time, uptime, true);
    saveDataGraph('cpr_downtime', time, downtime, true);

    nibe.log(`cpr_uptime: ${uptime}% | cpr_downtime: ${downtime}%`, 'diagnostic', 'debug');
}

async function runDiagnostic() {
    nibe.log(`Running diagnostic`, 'diagnostic', 'debug');

    // Prüft Verdichterstatus und schreibt cpr_runtime
    async function uptimeCheck() {
        try {
            const cpr = await getNibeData(hP['cpr_act']);
            const cprValue = (cpr && cpr.data) ? cpr.data : 0;

            if (cprValue >= 1) {
                // Verdichter läuft
                if (cpr_running === undefined || cpr_running === false) {
                    // Verdichter gerade gestartet
                    nibe.log(`Compressor just started`, 'diagnostic', 'debug');

                    // The efficiency of the last cycle was already counted when the compressor stopped.
                    if (false) {
                        nibe.log(
                            `Cycle completed before start. Run time: ${(runTime / 60000).toFixed()} min, Defrost time: ${(defrost_active_seconds / 60).toFixed(0)} min`,
                            'diagnostic',
                            'debug'
                        );
                        // runtime in Sekunden übergeben
                        await checkEfficiency(Math.round(runTime / 1000), defrost_active_seconds);
                        // optional: save efficiency snapshot
                        runTime = undefined;
                        defrost_active_seconds = 0;
                    }

                    savedRunTime = Date.now();
                    cpr_running = true;

                    // initial runtime point (0 min)
                    saveDataGraph('cpr_runtime', Date.now(), 0, true);
                } else {
                    // Verdichter weiterlaufend -> update laufende Laufzeit
                    const minutes = Number(((Date.now() - savedRunTime) / 60000).toFixed(0));
                    saveDataGraph('cpr_runtime', Date.now(), minutes, true);
                    nibe.log(`Compressor running. Run time: ${minutes} min`, 'diagnostic', 'debug');
                }
            } else {
                // Verdichter aus
                if (cpr_running === true) {
                    // gerade gestoppt
                    runTime = Date.now() - savedRunTime;
                    nibe.log(`Compressor just stopped. Run time: ${(runTime / 60000).toFixed(0)} min`, 'diagnostic', 'debug');

                    // Berechne Effizienz für den abgeschlossenen Zyklus
                    await checkEfficiency(Math.round(runTime / 1000), defrost_active_seconds);

                    // Reset für nächsten Zyklus
                    runTime = undefined;
                    defrost_active_seconds = 0;
                    cpr_running = false;
                    savedRunTime = Date.now(); // safe reset
                    // Setze runtime im Diagramm auf 0 (kein laufender Zyklus)
                    saveDataGraph('cpr_runtime', Date.now(), 0, true);
                } else if (cpr_running === undefined) {
                    nibe.log(`Compressor not running at startup`, 'diagnostic', 'debug');
                    cpr_running = false;
                    saveDataGraph('cpr_runtime', Date.now(), 0, true);
                } else {
                    // Verdichter bleibt aus -> sicherstellen dass runtime 0 ist
                    saveDataGraph('cpr_runtime', Date.now(), 0, true);
                }
            }
        } catch (err) {
            console.log('uptimeCheck error', err);
        }
    }

    // Prüft Enteisungsstatus und zählt aktive Enteisungssekunden
    async function defrostCheck() {
        // Doppel-Timer verhindern
        if (timer.diagnostic !== undefined && timer.diagnostic._idleTimeout > 0) {
            clearTimeout(timer.diagnostic);
        }

        try {
            const defrost = await getNibeData(hP['defrost_time']);
            const value = (defrost && defrost.data !== undefined) ? defrost.data : 65535;

            // 1) Keine Enteisung vorgesehen (65535)
            if (value === 65535) {
                nibe.log(`No defrost planned`, 'diagnostic', 'debug');
                saveDataGraph('defrosting', Date.now(), 0, true);
                // falls zuvor aktive Enteisung messwerte existierten, nichts weiter zu tun
            }

            // 2) Enteisung wird starten (Countdown > 0) — Wert in MINUTEN
            else if (value > 0) {
                // Wenn wir gerade von einer aktiven Enteisung kommen (d.h. vorher value==0), dann ist die Enteisung beendet
                if (defrost_saved === 0 && defrost_active_seconds > 0) {
                    nibe.log(`Defrost finished. Duration was ${(defrost_active_seconds / 60).toFixed(1)} min`, 'diagnostic', 'debug');
                    // Optional: Report/Graph oder Effizienzberechnung für abgeschlossenen Zyklus:
                    // checkEfficiency(...) wurde bereits bei Zyklusende aufgerufen, falls nötig kannst du hier noch weitere saves machen.
                    // Zurücksetzen der aktiven Sekundenzahl
                    defrost_active_seconds = 0;
                }

                nibe.log(`Defrost countdown: ${value} min left`, 'diagnostic', 'debug');
                saveDataGraph('defrosting', Date.now(), value, true);

                defrost_saved = value;
            }

            // 3) Enteisung aktiv (value == 0) — wir zählen Sekunden (in Minuten im Graph)
            else if (value === 0) {
                if (defrost_active_seconds === undefined) defrost_active_seconds = 0;
                defrost_active_seconds += (defrostTimer / 1000); // defrostTimer ist 60s => +60s
                nibe.log(`Defrost ACTIVE – running for ${defrost_active_seconds}s (${(defrost_active_seconds/60).toFixed(1)} min)`, 'diagnostic', 'debug');
                saveDataGraph('defrosting', Date.now(), Number((defrost_active_seconds / 60).toFixed(0)), true);
                defrost_saved = 0;
            }

        } catch (err) {
            nibe.log(`Defrost read failed: ${err}`, 'diagnostic', 'debug');
        }

        // Parallel Kompressor prüfen (und cpr_runtime aktualisieren)
        await uptimeCheck();

        // Timer wieder setzen
        timer.diagnostic = setTimeout(defrostCheck, defrostTimer);
    }

    // Start/Initialisierung
    try {
        let config = nibe.getConfig();
        if (config.system === undefined) {
            config.system = {};
            nibe.setConfig(config);
        }

        if (config.system.pump !== undefined && (config.system.pump == "F730" || config.system.pump == "F750" || config.system.pump == "VVM500")) {
            nibe.log(`Heatpump is supported, starting defrost check timer, interval: ${defrostTimer/1000} sec`, 'diagnostic', 'debug');
            if (timer.diagnostic === undefined || timer.diagnostic._idleTimeout === -1) {
                // initial call
                timer.diagnostic = setTimeout(defrostCheck, defrostTimer);
            }
        } else {
            nibe.log(`Heatpump is not supported`, 'diagnostic', 'debug');
        }
    } catch (err) {
        console.log('runDiagnostic init error', err);
    }
}

async function tenMinuteUpdate() {
    let config = nibe.getConfig();
    if(config.system.auto_update===undefined || config.system.auto_update===true) {
        getNibeData(hP['inside_set_s1']).catch(console.log);
        if(systems!==undefined && systems.s2===true) {
            getNibeData(hP['inside_set_s2']).catch(console.log);
        }
    }
}
async function minuteUpdate() {
    let config = nibe.getConfig();
    if(config.system.auto_update===undefined) {
        config.system.auto_update = true;
        nibe.setConfig(config);
    }
    if(config.system.auto_update===true) {
        getNibeData(hP['outside']).catch(console.log);
        getNibeData(hP['inside_s1']).catch(console.log);
        getNibeData(hP['curveadjust_s1']).catch(console.log);
        getNibeData(hP['setpoint_s1']).catch(console.log);
        getNibeData(hP['supply_s1']).catch(console.log);
        if(systems!==undefined && systems.s2===true) {
            getNibeData(hP['inside_s2']).catch(console.log);
            getNibeData(hP['curveadjust_s2']).catch(console.log);
            getNibeData(hP['setpoint_s2']).catch(console.log);
            getNibeData(hP['supply_s2']).catch(console.log);
        }
    }
}
const checkTranslation = (node) => {
    let config = nibe.getConfig();
    if(config.system===undefined) {
        config.system = {language:"SE"};
        nibe.setConfig(config);
    }
    if(config.system.language===undefined) {
        config.system.language = "SE";
        nibe.setConfig(config);
    }
    text = require(`./language-${config.system.language}.json`)
    node.context().global.set(`translate`, translate);
}
    console.log(text.starting)

    function nibeConfig(n) {
        RED.nodes.createNode(this,n);
        var cron = require('node-cron');
        let config = nibe.getConfig();
        if(config.price===undefined) {
            config.price = {};
            nibe.setConfig(config);
            nibe.log(`Sätter config för första gången för elprisregleringen.`,'price','debug');
        }
        if(config.price.enable_freq===undefined) {
            config.price.enable_freq = false
            config.price.block_add = false
            config.price.enable_dM_reset = false
            config.price.min_freq = 20
            config.price.max_freq = 35
            config.price.min_temp = -20
            config.price.max_temp = 0
            nibe.setConfig(config);
            nibe.log(`Sätter config för Elprisreglering till standardvärden för frekvensstyrning`,'price','debug');
        }
        nibeData.emit('config',nibe.getConfig());
        checkTranslation(this);
        const handleMQTT = (config) => {
            if(config.mqtt===undefined) config.mqtt = {};
            nibe.handleMQTT(config.mqtt.enable,config.mqtt.host,config.mqtt.port,config.mqtt.user,config.mqtt.pass, (err,result) => {
                if(err) this.warn(err);
                if(result===true) {
                    //console.log('MQTT broker is connected')
                } else {
                    //console.log('MQTT broker is disconnected')
                }
            })
        }
        
        const handleCore = (config,force=false) => {
            if(config.connection===undefined) config.connection = {};
            if(config.serial===undefined) config.serial = {};
            if(config.tcp===undefined) config.tcp = {};
            console.log(`Heatpump Series: ${config.connection.series}`);
            if(config.connection.series=="fSeries") {
                hP = loadRegisterMap(config);
            } else if(config.connection.series=="sSeries") {
                hP = loadRegisterMap(config);
            } else {
                hP;
            }
            if(tcp_host!==config.tcp.host || tcp_port!==config.tcp.port || serialPort!==config.serial.port || series!==config.connection.series || force===true) {
                nibe.stopCore(nibe.core).then(result => {
                    nibe.resetCore();
                    if(config.connection.series=="fSeries") {
                    if(config.serial.port!=="" && config.serial.port!==undefined && (config.connection.enable==="serial" || config.connection.enable==="nibegw")) {
                        if(nibe.core===undefined || nibe.core.connected===undefined || nibe.core.connected===false) {
                            initiateCore(null,config.serial.port, async (err,result)=> {
                                if(err) console.log(err);
                                let config = nibe.getConfig();
                                if(config.system===undefined) {
                                    config.system = {};
                                    nibe.setConfig(config);
                                }
                                var c1 = await getNibeData('40047').catch(console.log)
                                if(c1!==undefined && c1.data > 0) {
                                    hP.supply_s1 = "40047";
                                    console.log('Register 40047 found, using it for supply temp S1')
                                }
                                var c2 = await getNibeData('40071').catch(console.log)
                                if(c2!==undefined && c2.data > 0)  {
                                    hP.supply_s1 = "40071";
                                    console.log('Register 40071 found, using it for supply temp S1')
                                }
                                
                                //if(config.system.pump=="F750") hP.supply_s1 = "40047";
                                //if(config.system.pump=="F1345") hP.supply_s1 = "40071";
                                sendError('Kärnan',`Nibe ${config.system.pump} är ansluten`);
                                console.log('Core is connected');
                                updateData(true);
                                nibe.redOn();
                                this.register = nibe.getRegister();
                                this.context().global.set(`register`, this.register);
                                hP = loadRegisterMap(nibe.getConfig()) || hP;
                                nibeData.emit('ready',true);
                            })
                        }
                    }
                } else if(config.connection.series=="sSeries") {
                    if(config.tcp.host!==undefined && config.tcp.host!=="" && config.tcp.port!==undefined && config.tcp.port!=="" && config.connection.enable==="tcp") {
                        if(nibe.core===undefined || nibe.core.connected===undefined || nibe.core.connected===false) {
                            initiateCore(config.tcp.host,config.tcp.port, (err,result)=> {
                                if(err) console.log(err);
                                let config = nibe.getConfig();
                                if(config.system===undefined) {
                                    config.system = {};
                                    nibe.setConfig(config);
                                }
                                sendError('Kärnan',`Nibe ${config.tcp.pump} är ansluten`);
                                console.log('Core is connected');
                                updateData(true);
                                nibe.redOn();
                                this.register = nibe.getRegister();
                                this.context().global.set(`register`, this.register);
                                hP = loadRegisterMap(nibe.getConfig()) || hP;
                                nibeData.emit('ready',true);
                            })
                        }
                    }
                }
                });
                }
            serialPort = config.serial.port;
            series = config.connection.series;
            tcp_host = config.tcp.host;
            tcp_port = config.tcp.port;
        }
        const checkReady = (cb) => {
            if(nibe.core!==undefined && nibe.core.connected!==undefined && nibe.core.connected===true) {
                cb(null,nibe.core.connected);
            }
        }
        if(nibe.core!==undefined && nibe.core.connected!==undefined && nibe.core.connected===true) {
            runDiagnostic();
        } else {
            nibeData.on('ready', (data) => {
                runDiagnostic();
            })
        }
        handleCore(nibe.getConfig());
        handleMQTT(nibe.getConfig());
        nibe.requireGraph().then(result => {
            let config = nibe.getConfig();
            if(config.system===undefined || config.system.save_graph!==true) return;
            if(result===undefined) return;
            savedGraph = result;
            //this.context().global.set(`graphs`, result);
        },(err => {

        }));
        
        RED.httpAdmin.post("/config/:id", RED.auth.needsPermission("nibe-config.write"), function(req, res) {
            nibe.setConfig(req.body.config);
            handleCore(req.body.config);
            nibeData.emit(req.params.id,req.body.data);
            //handleMQTT(req.body);
        });
        RED.httpAdmin.get('/config', RED.auth.needsPermission("nibe-config.read"), function(req, res) {
            res.json(nibe.getConfig());
        });
        async function saveGraph() {
            const promise = new Promise((resolve,reject) => {
                let config = nibe.getConfig();
                
                    trimGraph().then(data => {
                        if(config.system.save_graph!==undefined && config.system.save_graph===true) {
                            if(savedGraph!==undefined && savedGraph.length!==0) {
                                nibe.saveGraph(savedGraph).then(result => {
                                    resolve(result);
                                },(err => {
                                    reject(err);
                                }));
                            }
                        } else {
                            reject('Not saving graphs')
                        }
                    })
                
            
        });
        return promise
        }
        function trimGraph() {
            const promise = new Promise((resolve,reject) => {
                for (var object in savedGraph) {
                    if (savedGraph.hasOwnProperty(object)) {
                        if(savedGraph[object]!==undefined && savedGraph[object].length>5000) {
                            let len = savedGraph[object].length-5000;
                            savedGraph[object].splice(0,len)
                        }
                    }
                }
                resolve()
            });
            return promise;
        }
        
        var everyminute = cron.schedule('*/1 * * * *', () => {
            if(nibe.core!==undefined && nibe.core.connected!==undefined && nibe.core.connected===true) {
                nibeData.emit('updateGraph');
                minuteUpdate();
                hotwaterPlugin();
                runFan()
            }
            
        })
        var threeminutes = cron.schedule('*/3 * * * *', () => {
            if(nibe.core!==undefined && nibe.core.connected!==undefined && nibe.core.connected===true) {
                updateData();
            }
            
        })
        var tenminutes = cron.schedule('*/10 * * * *', () => {
            if(nibe.core!==undefined && nibe.core.connected!==undefined && nibe.core.connected===true) {
                tenMinuteUpdate()
            }
        })

        var quarterlyWeather = cron.schedule('15,30,45 * * * *', () => {
            if (nibe.core !== undefined && nibe.core.connected === true) {
                updateData(true);
            }
        });

        var hourly = cron.schedule('0 * * * *', () => {
            if(nibe.core!==undefined && nibe.core.connected!==undefined && nibe.core.connected===true) {
            //let graph = this.context().global.get(`graphs`);
            saveGraph().catch(err => {
                
            });
            updateData(true);
            }
        })

    nibe.data.on('config',data => {
        if(timer.config!==undefined && timer.config._idleTimeout>0) {
            clearTimeout(timer.config);
        }
        timer.config = setTimeout(() => {
            nibeData.emit('config',data);
        }, 500);
        this.config = data;
        this.context().global.set(`config`, this.config);
    })

    
    nibe.data.on('data',data => {
        nibeData.emit(data.register,data);
        nibeData.emit('data',data);
        savedData[data.register] = data;
        saveDataGraph(data.register,Date.now(),data.raw_data)
        //console.log(`${data.register}, ${data.titel}: ${data.data} ${data.unit}`)
    })
    nibe.data.on('mqttData',data => {
        saveDataGraph(data.register,data.timestamp,data.raw_data,true)
    })
    var rmu_ready = false;
    nibe.data.on('rmu_ready',data => {
        rmu_ready = true;
        nibeData.emit('rmu_ready',data);
    });
    function checkRMU() {
        return rmu_ready;
    }
    nibe.data.on('updateSensor',data => {
        hP = loadRegisterMap(nibe.getConfig()) || hP;
                                nibeData.emit('ready',true);
    })
        nibe.data.on('fault',data => {
            if(data.from=="core") {
                sendError(data.from,data.message);
                nibe.core = undefined;
                handleCore(nibe.getConfig(),true);
            } else {
                sendError(data.from,data.message);
            }
            
        })        
        this.config = nibe.getConfig();
        this.saveGraph = saveGraph;
        this.suncalc = suncalc;
        this.savedData = getSavedData;
        this.savedGraph = getSavedGraph;
        this.systems = getSystems;
        this.updateConfig = updateConfig;
        this.nibe = nibe;
        this.cron = cron;
        this.text = text;
        this.checkRMU = checkRMU;
        this.nibeData = nibeData;
        this.initiatePlugin = initiatePlugin;
        this.updateData = updateData;
        this.hotwaterPlugin = hotwaterPlugin;
        this.runTibber = getCloudData;
        this.runFan = runFan;
        this.sendError = sendError;
        this.curveAdjust = curveAdjust;
        this.hP = gethP;
        this.checkReady = checkReady;
        this.translate = translate;
        this.on('close', function() {
            console.log('Closing listeners');
            nibeData.removeAllListeners();
            nibe.data.removeAllListeners();
            everyminute.stop();
            threeminutes.stop();
            tenminutes.stop();
            quarterlyWeather.stop();
            hourly.stop();
            clearTimeout(timer.diagnostic);
        });
    }
    
    RED.nodes.registerType("nibe-config",nibeConfig);

}

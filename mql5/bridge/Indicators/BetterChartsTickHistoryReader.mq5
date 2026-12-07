// Historical tick and bar synchronization runs in an indicator: CopyTicks,
// CopyRates and iBarShift return without blocking the EA's main thread here,
// whereas an EA can block for 45 seconds and miss heartbeats.
#property strict
#define BRIDGE_TICK_READER_VERSION "1.002"
#property version BRIDGE_TICK_READER_VERSION
// Tick page: int magic, 16-byte NUL-padded ASCII version, int error, int count, ticks.
#define BRIDGE_READER_MAGIC         0x54435032
#define BRIDGE_READER_VERSION_BYTES 16
// Bar page: int magic, the same 16-byte version, int flags, int error, int
// count, then `count` MqlRates records (32-byte header). Flag bit 0 marks a
// usable page and bit 1 the terminal's SERIES_SYNCHRONIZED state.
#define BRIDGE_BAR_READER_MAGIC         0x54434231
#define BRIDGE_READER_MODE_TICKS        0
#define BRIDGE_READER_MODE_INITIAL_BARS 1
#define BRIDGE_READER_MODE_OLDER_BARS   2
// Range page: the bars whose open lies in [InpFromMs, InpToMs), oldest first.
#define BRIDGE_READER_MODE_RANGE_BARS   3
#property indicator_chart_window
#property indicator_plots 0
#property indicator_buffers 0

input long InpFromMs = 1;
input uint InpCount = 5001;
input string InpResultFile = "";
input int InpMode = 0;
// End of a range-bar page (mode 3), in UTC milliseconds; exclusive.
input long InpToMs = 0;

int OnInit()
  {
   if(StringFind(InpResultFile,"TradeCanvasTicks\\")!=0 || StringFind(InpResultFile,"..")>=0)
      return INIT_PARAMETERS_INCORRECT;
   // Dependent iCustom indicators receive no timer events. One bounded attempt
   // runs during initialization; the EA launches a fresh instance per attempt.
   if(InpMode==BRIDGE_READER_MODE_TICKS)
     {
      if(InpFromMs<0 || InpCount<2 || InpCount>262145)
         return INIT_PARAMETERS_INCORRECT;
      ReadTickPage();
      return INIT_SUCCEEDED;
     }
   if(InpMode==BRIDGE_READER_MODE_INITIAL_BARS)
     {
      if(InpCount<1 || InpCount>1000)
         return INIT_PARAMETERS_INCORRECT;
      ReadBarPage(false);
      return INIT_SUCCEEDED;
     }
   if(InpMode==BRIDGE_READER_MODE_OLDER_BARS)
     {
      if(InpFromMs<=0 || InpCount<1 || InpCount>1000)
         return INIT_PARAMETERS_INCORRECT;
      ReadBarPage(true);
      return INIT_SUCCEEDED;
     }
   if(InpMode==BRIDGE_READER_MODE_RANGE_BARS)
     {
      if(InpFromMs<0 || InpToMs<=InpFromMs || InpCount<1 || InpCount>20000)
         return INIT_PARAMETERS_INCORRECT;
      ReadBarRange();
      return INIT_SUCCEEDED;
     }
   return INIT_PARAMETERS_INCORRECT;
  }

// The terminal's SERIES_SYNCHRONIZED flag: a page is usable only once the series
// is synchronized, so both bar readers ask it the same way.
bool IsSeriesSynchronized()
  {
   long synchronized_flag=0;
   return (SeriesInfoInteger(_Symbol,_Period,SERIES_SYNCHRONIZED,synchronized_flag) && synchronized_flag!=0);
  }

// Opens the staging `.tmp` page and writes the header every page shares: the
// page magic and the NUL-padded ASCII reader version. `staging` receives the
// staging path the caller commits or deletes.
int OpenStagingPage(const int magic,string &staging)
  {
   staging=InpResultFile+".tmp";
   const int file=FileOpen(staging,FILE_WRITE|FILE_BIN);
   if(file==INVALID_HANDLE) return INVALID_HANDLE;
   uchar version[BRIDGE_READER_VERSION_BYTES];
   ArrayInitialize(version,0);
   StringToCharArray(BRIDGE_TICK_READER_VERSION,version,0,BRIDGE_READER_VERSION_BYTES-1,CP_ACP);
   FileWriteInteger(file,magic,INT_VALUE);
   FileWriteArray(file,version,0,BRIDGE_READER_VERSION_BYTES);
   return file;
  }

// Closes the staging page and renames it into place. A short write or a failed
// rename deletes it: the EA sees only a closed, complete page, never a partially
// written file.
void CommitStagingPage(const int file,const string staging,const uint written,const int count)
  {
   FileClose(file);
   if(written!=(uint)count) { FileDelete(staging); return; }
   if(!FileMove(staging,0,InpResultFile,FILE_REWRITE)) return;
  }

void ReadTickPage()
  {
   MqlTick ticks[];
   ResetLastError();
   const int copied=CopyTicks(_Symbol,ticks,COPY_TICKS_ALL,(ulong)MathMax(1,InpFromMs),InpCount);
   int error=GetLastError();
   // A synchronizing fragment is an error result, never a complete page.
   if(copied<0 && error==0) error=4403;
   const int count=(error==0 ? copied : 0);
   string staging;
   const int file=OpenStagingPage(BRIDGE_READER_MAGIC,staging);
   if(file==INVALID_HANDLE) return;
   FileWriteInteger(file,error,INT_VALUE);
   FileWriteInteger(file,count,INT_VALUE);
   const uint written=(count>0 ? FileWriteArray(file,ticks,0,count) : 0);
   CommitStagingPage(file,staging,written,count);
  }

// Writes one bar page atomically: a staging `.tmp` file, then the rename that
// makes it visible, so the EA never reads a partially written page. Bit 0 of
// the flags marks a usable page, bit 1 the terminal's synchronised state; the
// reader's error code travels beside them.
void WriteBarPageFile(const MqlRates &rates[],const int count,const bool ready,const bool synchronized,const int error)
  {
   const int flags=(ready ? 1 : 0) | (synchronized ? 2 : 0);
   string staging;
   const int file=OpenStagingPage(BRIDGE_BAR_READER_MAGIC,staging);
   if(file==INVALID_HANDLE) return;
   FileWriteInteger(file,flags,INT_VALUE);
   FileWriteInteger(file,error,INT_VALUE);
   FileWriteInteger(file,count,INT_VALUE);
   const uint written=(count>0 ? FileWriteArray(file,rates,0,count) : 0);
   CommitStagingPage(file,staging,written,count);
  }

// One bar page, newest bars or the page strictly older than InpFromMs. The EA
// waits on the result file, so a series MT5 still builds cannot stall its
// timer. A page is usable only once the series is synchronized, except for a
// full page, which is valid whatever the flag says; `flags` reports both.
void ReadBarPage(const bool older)
  {
   const bool synchronized=IsSeriesSynchronized();
   MqlRates rates[];
   int copied=0;
   bool ready=false;
   int error=0;
   if(!older)
     {
      ArraySetAsSeries(rates,false);
      ResetLastError();
      const int result=CopyRates(_Symbol,_Period,0,(int)InpCount,rates);
      error=GetLastError();
      ArraySetAsSeries(rates,false);
      if(result>0)
        {
         copied=result;
         ready=synchronized;
        }
     }
   else
     {
      // The anchor is the open time of the oldest candle the EA holds, so the
      // page starts at the bar immediately older than it.
      ResetLastError();
      const int shift=iBarShift(_Symbol,_Period,(datetime)(InpFromMs/1000),false);
      error=GetLastError();
      if(shift<0)
        {
         // Without a synchronized, non-empty series there is nothing to place
         // the anchor against yet; with one, the anchor precedes the first bar.
         ready=(synchronized && Bars(_Symbol,_Period)>0);
         copied=0;
        }
      else
        {
         ArraySetAsSeries(rates,false);
         ResetLastError();
         const int result=CopyRates(_Symbol,_Period,shift+1,(int)InpCount,rates);
         error=GetLastError();
         ArraySetAsSeries(rates,false);
         if(result>=0)
           {
            copied=result;
            ready=(copied==(int)InpCount || synchronized);
           }
        }
     }
   // A series MT5 is still building is "not ready yet", never empty history.
   if(!ready && error==0) error=4066;
   const int count=(ready ? copied : 0);
   WriteBarPageFile(rates,count,ready,synchronized,error);
  }

// The bars whose open lies in [InpFromMs, InpToMs), read by time range rather
// than by an anchor bar, so a caller holding two instants needs no bar shift.
// A series still synchronizing is "not ready yet", never an empty range.
void ReadBarRange()
  {
   const bool synchronized=IsSeriesSynchronized();
   MqlRates rates[];
   ArraySetAsSeries(rates,false);
   ResetLastError();
   const int result=CopyRates(_Symbol,_Period,(datetime)(InpFromMs/1000),(datetime)((InpToMs-1)/1000),rates);
   int error=GetLastError();
   ArraySetAsSeries(rates,false);
   const bool ready=(synchronized && result>=0);
   int count=(ready ? result : 0);
   if(count>(int)InpCount) count=(int)InpCount;
   if(!ready && error==0) error=4066;
   WriteBarPageFile(rates,count,ready,synchronized,error);
  }

int OnCalculate(const int rates_total,const int prev_calculated,const int begin,const double &price[])
  {
   return rates_total;
  }

void OnDeinit(const int reason)
  {
   FileDelete(InpResultFile+".tmp");
   FileDelete(InpResultFile);
  }

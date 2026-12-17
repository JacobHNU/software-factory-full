using Prism.Commands;
using Prism.Mvvm;

namespace CalendarNotes.Shell
{
    public class MainWindowViewModel : BindableBase
    {
        private string _title = "日历记事本";

        public MainWindowViewModel()
        {
            FocusTodayCommand = new DelegateCommand(FocusToday);
        }

        public string Title
        {
            get { return _title; }
            set { SetProperty(ref _title, value); }
        }

        public DelegateCommand FocusTodayCommand { get; private set; }

        private void FocusToday()
        {
            Title = "日历记事本";
        }
    }
}

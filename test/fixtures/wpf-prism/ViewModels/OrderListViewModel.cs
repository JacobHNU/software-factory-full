using Prism.Commands;
using Prism.Mvvm;

namespace Demo.ViewModels
{
    public class OrderListViewModel : BindableBase
    {
        private string _title = "订单";

        public string Title
        {
            get => _title;
            set => SetProperty(ref _title, value);
        }

        public DelegateCommand RefreshCommand { get; }

        public OrderListViewModel()
        {
            RefreshCommand = new DelegateCommand(Refresh);
        }

        private void Refresh()
        {
        }
    }
}

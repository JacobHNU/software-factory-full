using Prism.Ioc;
using Prism.Modularity;
using Demo.Views;

namespace Demo.Modules
{
    public class OrdersModule : IModule
    {
        public void RegisterTypes(IContainerRegistry containerRegistry)
        {
            containerRegistry.RegisterForNavigation<OrderListView>();
        }

        public void OnInitialized(IContainerProvider containerProvider)
        {
        }
    }
}
